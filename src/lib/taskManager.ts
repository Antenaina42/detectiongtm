import fs from 'fs';
import path from 'path';

export interface TaskResult {
  row: number;
  company: string;
  url: string;
  phone: string;
  otherPhones: string;
  gtm: string;
  gads: string;
  signal: 'Balise détectée' | 'Organic';
  status: 'success' | 'error' | 'pending';
  errorMessage?: string;
}

export interface Task {
  id: string;
  status: 'idle' | 'running' | 'paused' | 'completed' | 'failed';
  progress: number;
  total: number;
  processed: number;
  gtmCount: number;
  gadsCount: number;
  detectedCount: number;
  organicCount: number;
  errorsCount: number;
  results: TaskResult[];
  originalFileName: string;
  filePath: string;
  createdAt: number;
  updatedAt: number;
}

const DATA_DIR = path.join(process.cwd(), 'temp_data');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function saveTask(task: Task): void {
  ensureDataDir();
  task.updatedAt = Date.now();
  const filePath = path.join(DATA_DIR, `${task.id}.json`);
  fs.writeFileSync(filePath, JSON.stringify(task, null, 2), 'utf-8');
}

export function getTask(id: string): Task | null {
  ensureDataDir();
  const filePath = path.join(DATA_DIR, `${id}.json`);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    const data = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(data) as Task;
  } catch (error) {
    console.error(`Error reading task ${id}:`, error);
    return null;
  }
}

export function listTasks(): Task[] {
  ensureDataDir();
  try {
    const files = fs.readdirSync(DATA_DIR).filter(f => f.endsWith('.json'));
    return files
      .map(f => {
        try {
          const data = fs.readFileSync(path.join(DATA_DIR, f), 'utf-8');
          return JSON.parse(data) as Task;
        } catch {
          return null;
        }
      })
      .filter((t): t is Task => t !== null)
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export function getUploadPath(fileName: string): string {
  ensureDataDir();
  return path.join(DATA_DIR, `${Date.now()}-${fileName}`);
}

declare global {
  var activeTasks: Map<string, Task> | undefined;
}

const activeTasks = globalThis.activeTasks || new Map<string, Task>();
if (process.env.NODE_ENV !== 'production') {
  globalThis.activeTasks = activeTasks;
}

export function getActiveTask(id: string): Task | undefined {
  return activeTasks.get(id);
}

export function setActiveTask(id: string, task: Task): void {
  activeTasks.set(id, task);
  saveTask(task);
}

export function removeActiveTask(id: string): void {
  activeTasks.delete(id);
}

// Format phone numbers: French numbers (+33 + remaining digits, removing leading 0), others written simply
// Helper to format 9 digits as "+33 X XX XX XX XX"
function formatFrenchSpaced(digits9: string): string {
  if (digits9.length !== 9) return `+33${digits9}`;
  const d0 = digits9.charAt(0);
  const p1 = digits9.substring(1, 3);
  const p2 = digits9.substring(3, 5);
  const p3 = digits9.substring(5, 7);
  const p4 = digits9.substring(7, 9);
  return `+33 ${d0} ${p1} ${p2} ${p3} ${p4}`;
}

// Helper to format a single phone number
export function formatSinglePhone(part: string): string {
  if (!part) return '';
  // Pre-clean: remove "(0)" which is commonly used in French numbers
  let cleaned = part.replace(/\(0\)/g, '');
  
  // Check if it's a French number with country code inside parentheses like "(+33)"
  const hasPlus33InParens = /\(\+33\)/i.test(cleaned);
  
  // Clean all non-digit characters, except keep leading plus if it exists
  const hasLeadingPlus = cleaned.trim().startsWith('+') || hasPlus33InParens;
  
  // Strip everything except digits
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return part.trim();

  // Reconstruct with plus if it had it
  let working = (hasLeadingPlus ? '+' : '') + digits;

  // Check if it is a French number:
  // Case 1: starts with +33
  if (working.startsWith('+33')) {
    let num = working.substring(3);
    if (num.startsWith('0')) {
      num = num.substring(1); // remove leading zero after +33
    }
    return formatFrenchSpaced(num);
  }
  
  // Case 2: starts with 0033
  if (working.startsWith('0033')) {
    let num = working.substring(4);
    if (num.startsWith('0')) {
      num = num.substring(1);
    }
    return formatFrenchSpaced(num);
  }

  // Case 3: starts with 33 and has 11 digits (e.g. 33612345678)
  if (working.startsWith('33') && digits.length === 11) {
    return formatFrenchSpaced(digits.substring(2));
  }

  // Case 4: starts with 0 (French national format, e.g. 0612345678 or special 0826101234)
  if (working.startsWith('0') && digits.length === 10) {
    return formatFrenchSpaced(digits.substring(1));
  }

  // Case 5: 9 digits total, and the first digit is 1, 2, 3, 4, 6, 7, or 9 (French number missing leading zero)
  if (digits.length === 9 && ['1', '2', '3', '4', '6', '7', '9'].includes(digits.charAt(0))) {
    return formatFrenchSpaced(digits);
  }

  // Case 6: 11 digits total, starts with 31, and the 3rd digit is 1, 2, 3, 4, 6, 7, or 9 (typo of 33 as 31)
  if (working.startsWith('31') && digits.length === 11 && ['1', '2', '3', '4', '6', '7', '9'].includes(digits.charAt(2))) {
    return formatFrenchSpaced(digits.substring(2));
  }

  // If it doesn't match French number criteria, write the digits simply
  return digits;
}

// Format phone numbers: French numbers (+33 X XX XX XX XX, removing leading 0), others written simply
export function formatPhoneNumber(val: any): string {
  if (val === undefined || val === null) return '';
  const str = val.toString().trim();
  if (!str) return '';

  // Split by slash, comma, or "ou" to handle multiple numbers in a single cell
  const parts = str.split(/[\/,]|\bou\b/i);
  const formattedParts = parts.map((part: string) => formatSinglePhone(part));

  return formattedParts.join(' / ');
}

// Format other phone numbers: split by semicolon, and format using the same rules
export function formatOtherPhones(val: any): string {
  if (val === undefined || val === null) return '';
  const str = val.toString().trim();
  if (!str) return '';

  // Split by semicolon (;)
  const parts = str.split(';');
  const formattedParts = parts.map((part: string) => {
    // If a part has sub-separators like comma/slash/ou, split and format them too
    const subParts = part.split(/[\/,]|\bou\b/i);
    return subParts.map((sp: string) => formatSinglePhone(sp)).join(' / ');
  });

  // Join back using semicolon and a space
  return formattedParts.map((p: string) => p.trim()).filter((p: string) => p !== '').join('; ');
}

