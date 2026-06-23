import { NextRequest, NextResponse } from 'next/server';
import { 
  getTask, 
  saveTask, 
  getActiveTask, 
  setActiveTask, 
  removeActiveTask, 
  Task, 
  TaskResult 
} from '@/lib/taskManager';

// Allow self-signed or invalid SSL certificates in our web crawler context
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// GET task status and details
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');

  if (!id) {
    return NextResponse.json({ error: 'ID de tâche manquant.' }, { status: 400 });
  }

  // First try active tasks in memory, fallback to disk
  const task = getActiveTask(id) || getTask(id);

  if (!task) {
    return NextResponse.json({ error: 'Tâche non trouvée.' }, { status: 404 });
  }

  return NextResponse.json(task);
}

// POST start or pause a task
export async function POST(req: NextRequest) {
  try {
    const { id, action } = await req.json();

    if (!id || !action) {
      return NextResponse.json({ error: 'ID de tâche ou action manquante.' }, { status: 400 });
    }

    const task = getActiveTask(id) || getTask(id);

    if (!task) {
      return NextResponse.json({ error: 'Tâche non trouvée.' }, { status: 404 });
    }

    if (action === 'start') {
      if (task.status === 'running') {
        return NextResponse.json({ success: true, status: 'running', message: 'Tâche déjà en cours.' });
      }

      task.status = 'running';
      setActiveTask(task.id, task);

      // Trigger background processing (do NOT await it to avoid blocking the HTTP response)
      startProcessing(task.id).catch(err => {
        console.error(`Error in background processing of task ${task.id}:`, err);
        const t = getActiveTask(task.id) || getTask(task.id);
        if (t) {
          t.status = 'failed';
          saveTask(t);
          removeActiveTask(t.id);
        }
      });

      return NextResponse.json({ success: true, status: 'running' });
    } else if (action === 'pause') {
      // Mark it as paused in memory and on disk
      task.status = 'paused';
      // Saving it on disk or updating memory will cause workers to break on the next loop
      setActiveTask(task.id, task);
      return NextResponse.json({ success: true, status: 'paused' });
    } else {
      return NextResponse.json({ error: 'Action non supportée.' }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Error managing task:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// Background processing loop
async function startProcessing(taskId: string) {
  const task = getActiveTask(taskId) || getTask(taskId);
  if (!task) return;

  // Let's get all pending indices
  const pendingIndices = task.results
    .map((r, idx) => ({ r, idx }))
    .filter(item => item.r.status === 'pending')
    .map(item => item.idx);

  let indexPointer = 0;
  // Concurrency limit: 15 sites at a time
  const concurrency = 15;

  const worker = async () => {
    while (true) {
      // Check current task state inside loop to see if user requested Pause
      const currentTask = getActiveTask(taskId);
      if (!currentTask || currentTask.status !== 'running') {
        break;
      }

      // Atomically grab next index
      const targetIndex = pendingIndices[indexPointer++];
      if (targetIndex === undefined) {
        break;
      }

      const rowResult = currentTask.results[targetIndex];
      
      try {
        const { gtm, gads } = await checkUrl(rowResult.url);

        // Re-get task to ensure we are modifying the latest reference in memory
        const t = getActiveTask(taskId);
        if (!t || t.status !== 'running') break;

        rowResult.gtm = gtm;
        rowResult.gads = gads;
        rowResult.status = 'success';
        rowResult.signal = (gtm !== 'Absent' || gads !== 'Absent') ? 'Balise détectée' : 'Organic';

        // Update statistics
        t.processed++;
        if (gtm !== 'Absent') t.gtmCount++;
        if (gads !== 'Absent') t.gadsCount++;
        if (gtm !== 'Absent' || gads !== 'Absent') {
          t.detectedCount++;
        } else {
          t.organicCount++;
        }
        t.progress = Math.round((t.processed / t.total) * 100);

        setActiveTask(t.id, t);
      } catch (err: any) {
        const t = getActiveTask(taskId);
        if (!t || t.status !== 'running') break;

        rowResult.status = 'error';
        rowResult.errorMessage = err.message || 'Erreur de connexion';
        rowResult.gtm = 'Absent';
        rowResult.gads = 'Absent';
        rowResult.signal = 'Organic';

        // An error request still counts as processed
        t.processed++;
        t.organicCount++;
        t.errorsCount++;
        t.progress = Math.round((t.processed / t.total) * 100);

        setActiveTask(t.id, t);
      }
    }
  };

  // Launch workers in parallel
  const workers = Array.from({ length: Math.min(concurrency, pendingIndices.length) }, worker);
  await Promise.all(workers);

  // Final status update once all workers finish (or break)
  const finalTask = getActiveTask(taskId);
  if (finalTask) {
    if (finalTask.processed >= finalTask.total) {
      finalTask.status = 'completed';
    } else if (finalTask.status === 'running') {
      finalTask.status = 'paused';
    }
    saveTask(finalTask);
    removeActiveTask(finalTask.id);
  }
}

// Check a single URL for tags
async function checkUrl(urlStr: string): Promise<{ gtm: string; gads: string }> {
  if (!urlStr) {
    throw new Error('URL manquante');
  }

  let url = urlStr.trim();
  // Basic domain sanitization (e.g. "google.com" -> "https://google.com")
  if (!/^https?:\/\//i.test(url)) {
    url = 'https://' + url;
  }

  try {
    return await fetchAndDetect(url);
  } catch (err: any) {
    // If https fails, try fallback to http (covers certificate mismatch / local test sites)
    if (url.startsWith('https://')) {
      const httpUrl = url.replace(/^https:\/\//i, 'http://');
      try {
        return await fetchAndDetect(httpUrl);
      } catch (httpErr: any) {
        throw new Error(httpErr.message || 'Erreur de connexion HTTP');
      }
    }
    throw new Error(err.message || 'Erreur de connexion');
  }
}

// Fetch helper with timeout and content-type verification
async function fetchAndDetect(targetUrl: string): Promise<{ gtm: string; gads: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000); // 8 seconds timeout

  try {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fr,fr-FR;q=0.9,en;q=0.8',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache',
      },
      signal: controller.signal,
      redirect: 'follow',
    });

    const contentType = res.headers.get('content-type') || '';
    
    // We only parse HTML. Avoid downloading huge files like PDFs or videos.
    if (!contentType.toLowerCase().includes('text/html') && !contentType.toLowerCase().includes('application/xhtml+xml')) {
      throw new Error(`Format non-HTML (${contentType.split(';')[0]})`);
    }

    const html = await res.text();
    return await detectTags(html);
  } finally {
    clearTimeout(timeoutId);
  }
}

// Fetch GTM JS content with a short timeout
async function fetchGtmScript(gtmId: string): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000); // 8 seconds timeout for GTM file

  try {
    console.log(`[GTM FETCH] Fetching GTM script for ID: ${gtmId}`);
    const res = await fetch(`https://www.googletagmanager.com/gtm.js?id=${gtmId}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      },
      signal: controller.signal,
      cache: 'no-store', // Disable Next.js fetch caching
    } as any);
    if (!res.ok) {
      console.error(`[GTM FETCH] Failed to fetch script for ${gtmId}, status: ${res.status}`);
      return '';
    }
    const text = await res.text();
    console.log(`[GTM FETCH] Successfully fetched script for ${gtmId}, length: ${text.length}`);
    return text;
  } catch (err: any) {
    console.error(`[GTM FETCH] Error fetching script for ${gtmId}:`, err);
    return '';
  } finally {
    clearTimeout(timeoutId);
  }
}

// Parse HTML contents to extract specific GTM and AW codes (robust detection + GTM container scanning)
async function detectTags(html: string): Promise<{ gtm: string; gads: string }> {
  // 1. Google Tag Manager (GTM) ID Extraction (e.g. GTM-XXXXXX)
  const gtmMatches = html.match(/GTM-[A-Z0-9]{4,12}/gi) || [];
  const uniqueGtm = Array.from(new Set(gtmMatches.map(m => m.toUpperCase())));
  const gtm = uniqueGtm.length > 0 ? uniqueGtm.join(', ') : 'Absent';
  console.log(`[TAG DETECT] Found GTM IDs: ${JSON.stringify(uniqueGtm)}`);

  // 2. Google Ads ID Extraction (e.g. AW-XXXXXXXXX, google_conversion_id, conversion URLs)
  const gadsList: string[] = [];

  // Pattern A: Match standard AW- prefixed IDs (e.g. AW-123456789)
  const standardMatches = html.match(/AW-[0-9]{5,15}/gi) || [];
  standardMatches.forEach(m => gadsList.push(m.toUpperCase()));
  console.log(`[TAG DETECT] Direct AW- matches: ${JSON.stringify(standardMatches)}`);

  // Pattern B: Match google_conversion_id variable (e.g. google_conversion_id = 987654321)
  const convIdRegex = /google_conversion_id\s*=\s*(['"]?)([0-9]{5,15})\1/gi;
  let match;
  while ((match = convIdRegex.exec(html)) !== null) {
    if (match[2]) {
      console.log(`[TAG DETECT] Found google_conversion_id: ${match[2]}`);
      gadsList.push(`AW-${match[2]}`);
    }
  }

  // Pattern C: Match googleadservices conversion URL (e.g. googleadservices.com/pagead/conversion/123456789/)
  const convUrlRegex = /googleadservices\.com\/pagead\/conversion\/([0-9]{5,15})/gi;
  while ((match = convUrlRegex.exec(html)) !== null) {
    if (match[1]) {
      console.log(`[TAG DETECT] Found googleadservices conversion: ${match[1]}`);
      gadsList.push(`AW-${match[1]}`);
    }
  }

  // 3. Scan each GTM container script for nested Google Ads IDs (to match Tag Assistant extension)
  if (uniqueGtm.length > 0) {
    for (const gtmId of uniqueGtm) {
      try {
        console.log(`[TAG DETECT] Triggering GTM container fetch for ${gtmId}`);
        const gtmScript = await fetchGtmScript(gtmId);
        if (gtmScript) {
          // A. Match AW- inside GTM container JS
          const gtmAwMatches = gtmScript.match(/AW-[0-9]{5,15}/gi) || [];
          console.log(`[TAG DETECT] GTM container ${gtmId} AW- matches: ${JSON.stringify(gtmAwMatches)}`);
          gtmAwMatches.forEach(m => gadsList.push(m.toUpperCase()));

          // B. Match conversionId values inside GTM container JS
          const gtmConvIdRegex = /vtp_conversionId['"]\s*:\s*['"]([0-9]{5,15})['"]/gi;
          let gtmMatch;
          while ((gtmMatch = gtmConvIdRegex.exec(gtmScript)) !== null) {
            if (gtmMatch[1]) {
              console.log(`[TAG DETECT] GTM container ${gtmId} vtp_conversionId: AW-${gtmMatch[1]}`);
              gadsList.push(`AW-${gtmMatch[1]}`);
            }
          }
        } else {
          console.warn(`[TAG DETECT] GTM container script for ${gtmId} is empty or failed to fetch.`);
        }
      } catch (gtmErr) {
        console.error(`Error scanning GTM container ${gtmId}:`, gtmErr);
      }
    }
  }

  const uniqueGads = Array.from(new Set(gadsList));
  const gads = uniqueGads.length > 0 ? uniqueGads.join(', ') : 'Absent';
  console.log(`[TAG DETECT] Final output: GTM=${gtm}, GADS=${gads}`);

  return { gtm, gads };
}
