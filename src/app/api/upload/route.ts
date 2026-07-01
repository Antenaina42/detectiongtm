import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import { saveTask, Task, TaskResult, getUploadPath, formatPhoneNumber, formatOtherPhones } from '@/lib/taskManager';

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File;

    if (!file) {
      return NextResponse.json({ error: 'Aucun fichier fourni.' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Save uploaded file
    const originalFileName = file.name;
    const isXls = originalFileName.toLowerCase().endsWith('.xls');
    let filePath = getUploadPath(originalFileName);
    fs.writeFileSync(filePath, buffer);

    // If it is a legacy .xls file, convert it to .xlsx first so exceljs can read it
    if (isXls) {
      const { convertExcelFormat } = require('@/lib/excelConverter');
      const targetPath = filePath + '.xlsx';
      console.log(`[UPLOAD] Converting uploaded legacy .xls to .xlsx: ${filePath} -> ${targetPath}`);
      const success = convertExcelFormat(filePath, targetPath);
      if (!success) {
        return NextResponse.json({ error: 'Échec de la conversion du fichier .xls en format lisible (.xlsx). Assurez-vous que Microsoft Excel est installé.' }, { status: 400 });
      }
      filePath = targetPath;
    }

    // Parse Excel to extract rows
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const worksheet = workbook.worksheets[0]; // read first sheet

    if (!worksheet) {
      return NextResponse.json({ error: 'Le fichier Excel est vide.' }, { status: 400 });
    }

    // Determine headers
    const headerRow = worksheet.getRow(1);
    let urlColIndex = 3; // default column C (1-indexed is 3)
    let companyColIndex = 1; // default column A (1-indexed is 1)
    let phoneColIndex = 4; // default column D (1-indexed is 4)
    let otherPhonesColIndex = -1; // default to -1 (not found)

    headerRow.eachCell((cell, colNumber) => {
      const value = cell.value?.toString().toLowerCase() || '';
      if (value.includes('url')) {
        urlColIndex = colNumber;
      } else if (value.includes('societ') || value.includes('sociét') || value.includes('company') || value.includes('entreprise')) {
        companyColIndex = colNumber;
      } else if (value.includes('autre') || value.includes('other')) {
        otherPhonesColIndex = colNumber;
      } else if (value.includes('phone') || value.includes('teleph') || value.includes('tél') || value.includes('tel')) {
        phoneColIndex = colNumber;
      }
    });

    const results: TaskResult[] = [];
    let totalRows = 0;

    worksheet.eachRow((row, rowNumber) => {
      // Skip header row
      if (rowNumber === 1) return;

      const urlValue = row.getCell(urlColIndex).value as any;
      const companyValue = row.getCell(companyColIndex).value as any;
      const phoneValue = row.getCell(phoneColIndex).value as any;
      
      let otherPhonesValue: any = null;
      if (otherPhonesColIndex !== -1) {
        otherPhonesValue = row.getCell(otherPhonesColIndex).value;
      }

      // Extract URL string (excel cells can have Hyperlink objects)
      let url = '';
      if (urlValue) {
        if (typeof urlValue === 'object' && 'text' in urlValue && 'hyperlink' in urlValue) {
          url = urlValue.hyperlink || urlValue.text || '';
        } else if (typeof urlValue === 'object' && 'text' in urlValue) {
          url = urlValue.text || '';
        } else {
          url = urlValue.toString();
        }
      }

      let company = '';
      if (companyValue) {
        if (typeof companyValue === 'object' && 'text' in companyValue) {
          company = companyValue.text || '';
        } else {
          company = companyValue.toString();
        }
      }

      let phone = '';
      if (phoneValue) {
        phone = phoneValue.toString().trim();
      }

      let otherPhones = '';
      if (otherPhonesValue) {
        otherPhones = otherPhonesValue.toString().trim();
      }

      url = url.trim();
      company = company.trim();
      phone = formatPhoneNumber(phone);
      otherPhones = formatOtherPhones(otherPhones);

      // Only count rows that have a URL or company, but we must process them if there is a URL
      if (url || company) {
        totalRows++;
        results.push({
          row: rowNumber,
          company: company || `Ligne ${rowNumber}`,
          url: url,
          phone: phone,
          otherPhones: otherPhones,
          gtm: 'Absent',
          gads: 'Absent',
          signal: 'Organic',
          status: 'pending',
        });
      }
    });

    const taskId = `task_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const task: Task = {
      id: taskId,
      status: 'idle',
      progress: 0,
      total: results.length,
      processed: 0,
      gtmCount: 0,
      gadsCount: 0,
      detectedCount: 0,
      organicCount: 0,
      errorsCount: 0,
      results: results,
      originalFileName: originalFileName,
      filePath: filePath,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    saveTask(task);

    return NextResponse.json({
      taskId,
      totalRows: task.total,
      originalFileName,
    });
  } catch (error: any) {
    console.error('Error uploading and parsing Excel:', error);
    return NextResponse.json({ error: `Erreur d'import : ${error.message}` }, { status: 500 });
  }
}
