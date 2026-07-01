import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import { getTask, getActiveTask } from '@/lib/taskManager';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'ID de tâche manquant.' }, { status: 400 });
    }

    const task = getActiveTask(id) || getTask(id);

    if (!task) {
      return NextResponse.json({ error: 'Tâche non trouvée.' }, { status: 404 });
    }

    if (!fs.existsSync(task.filePath)) {
      return NextResponse.json({ error: 'Fichier Excel d\'origine non trouvé sur le serveur.' }, { status: 410 });
    }

    // Load original workbook
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(task.filePath);
    const worksheet = workbook.worksheets[0];

    if (!worksheet) {
      return NextResponse.json({ error: 'Feuille Excel non trouvée.' }, { status: 500 });
    }

    // Identify GTM, Google Ads, and Signal columns
    // We default to F (6), G (7), and H (8)
    const headerRow = worksheet.getRow(1);
    let gtmColIndex = 6;
    let gadsColIndex = 7;
    let signalColIndex = 8;
    let phoneColIndex = 4; // default column D (4)
    let otherPhonesColIndex = -1; // default to -1 (not found)

    headerRow.eachCell((cell, colNumber) => {
      const val = cell.value?.toString().toLowerCase() || '';
      if (val.includes('gtm')) {
        gtmColIndex = colNumber;
      } else if (val.includes('google ads') || val.includes('googleads') || val.includes('ads')) {
        gadsColIndex = colNumber;
      } else if (val.includes('signal') || val.includes('balise') || val.includes('status')) {
        signalColIndex = colNumber;
      } else if (val.includes('autre') || val.includes('other')) {
        otherPhonesColIndex = colNumber;
      } else if (val.includes('phone') || val.includes('teleph') || val.includes('tél') || val.includes('tel')) {
        phoneColIndex = colNumber;
      }
    });

    // Make sure we write header titles if they don't match, to be clean
    worksheet.getRow(1).getCell(gtmColIndex).value = 'GTM';
    worksheet.getRow(1).getCell(gadsColIndex).value = 'Google Ads';
    worksheet.getRow(1).getCell(signalColIndex).value = 'Signal';
    if (otherPhonesColIndex !== -1) {
      worksheet.getRow(1).getCell(otherPhonesColIndex).value = 'Autres numéros';
    }

    // Populate values from results
    task.results.forEach(result => {
      const row = worksheet.getRow(result.row);
      
      // Write formatted phone number from task results
      const phoneCell = row.getCell(phoneColIndex);
      phoneCell.value = result.phone;

      if (otherPhonesColIndex !== -1) {
        const otherCell = row.getCell(otherPhonesColIndex);
        otherCell.value = result.otherPhones;
      }

      if (result.status !== 'pending') {
        const gtmCell = row.getCell(gtmColIndex);
        gtmCell.value = result.gtm;
        
        const gadsCell = row.getCell(gadsColIndex);
        gadsCell.value = result.gads;
        
        const signalCell = row.getCell(signalColIndex);
        signalCell.value = result.signal;
      }
    });

    const isXls = task.originalFileName.toLowerCase().endsWith('.xls');
    const originalNameWithoutExt = path.parse(task.originalFileName).name;

    if (isXls) {
      try {
        const { convertExcelFormat } = require('@/lib/excelConverter');
        
        // Define temp paths inside temp_data folder (trusted location)
        const tempXlsxPath = path.join(process.cwd(), 'temp_data', `temp_download_${task.id}_${Date.now()}.xlsx`);
        const tempXlsPath = path.join(process.cwd(), 'temp_data', `temp_download_${task.id}_${Date.now()}.xls`);

        // Write current state to temp XLSX file
        await workbook.xlsx.writeFile(tempXlsxPath);

        // Convert it to XLS
        console.log(`[DOWNLOAD] Converting XLSX to XLS: ${tempXlsxPath} -> ${tempXlsPath}`);
        const success = convertExcelFormat(tempXlsxPath, tempXlsPath);

        if (success && fs.existsSync(tempXlsPath)) {
          // Read XLS file buffer
          const xlsBuffer = fs.readFileSync(tempXlsPath);
          
          // Cleanup temp files
          try {
            fs.unlinkSync(tempXlsxPath);
            fs.unlinkSync(tempXlsPath);
          } catch (cleanErr) {
            console.warn('[DOWNLOAD] Failed to delete temp files:', cleanErr);
          }

          const downloadFileName = `${originalNameWithoutExt}_analyse_${Date.now()}.xls`;
          return new NextResponse(xlsBuffer, {
            status: 200,
            headers: {
              'Content-Type': 'application/vnd.ms-excel',
              'Content-Disposition': `attachment; filename="${encodeURIComponent(downloadFileName)}"`,
              'Cache-Control': 'no-cache',
            },
          });
        } else {
          console.warn('[DOWNLOAD] XLS conversion failed, falling back to XLSX download.');
          // Cleanup XLSX temp file
          try { fs.unlinkSync(tempXlsxPath); } catch {}
          
          // Fallback to returning standard XLSX buffer
          const buffer = await workbook.xlsx.writeBuffer();
          const downloadFileName = `${originalNameWithoutExt}_analyse_${Date.now()}.xlsx`;
          return new NextResponse(buffer, {
            status: 200,
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="${encodeURIComponent(downloadFileName)}"`,
              'Cache-Control': 'no-cache',
            },
          });
        }
      } catch (err: any) {
        console.error('[DOWNLOAD] Exception during XLS conversion fallback to XLSX:', err);
      }
    }

    // Default XLSX writing (for files that were XLSX originally or if conversion failed)
    const buffer = await workbook.xlsx.writeBuffer();
    const downloadFileName = `${originalNameWithoutExt}_analyse_${Date.now()}.xlsx`;

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(downloadFileName)}"`,
        'Cache-Control': 'no-cache',
      },
    });
  } catch (error: any) {
    console.error('Error generating Excel download:', error);
    return NextResponse.json({ error: `Erreur lors de la génération du fichier : ${error.message}` }, { status: 500 });
  }
}

