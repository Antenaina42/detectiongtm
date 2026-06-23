import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

// Registers the temp_data folder in Excel's Trusted Locations registry key to bypass Protected View
export function registerTrustedLocation(): void {
  try {
    const tempDataDir = path.join(process.cwd(), 'temp_data');
    
    // Register in Current User registry (does not require admin privileges)
    const registerCmd = `powershell -NoProfile -ExecutionPolicy Bypass -Command "$reg = 'HKCU:\\Software\\Microsoft\\Office\\16.0\\Excel\\Security\\Trusted Locations\\TagScannerTemp'; if (-not (Test-Path $reg)) { New-Item -Path $reg -Force | Out-Null }; Set-ItemProperty -Path $reg -Name 'Path' -Value '${tempDataDir.replace(/\\/g, '/')}'; Set-ItemProperty -Path $reg -Name 'AllowSubfolders' -Value 1 -Type DWord; Set-ItemProperty -Name 'Description' -Path $reg -Value 'TagScanner temp folder'"`;
    execSync(registerCmd, { stdio: 'ignore', timeout: 5000 });
  } catch (err: any) {
    console.warn('[CONVERT] Warning: Failed to register trusted location in registry:', err.message);
  }
}

// Kill background Excel processes to unlock files
export function killExcelProcesses(): void {
  try {
    execSync('powershell -NoProfile -ExecutionPolicy Bypass -Command "Stop-Process -Name excel -Force -ErrorAction SilentlyContinue"', { stdio: 'ignore', timeout: 3000 });
  } catch (err) {
    // Ignore if not running or failed
  }
}

// Convert files using the VBScript converter (XLSX -> XLS or XLS -> XLSX)
export function convertExcelFormat(sourcePath: string, targetPath: string): boolean {
  try {
    // Ensure Trusted Location is registered
    registerTrustedLocation();
    
    // Kill lingering Excel instances
    killExcelProcesses();

    const absSource = path.resolve(sourcePath);
    const absTarget = path.resolve(targetPath);
    const vbsScriptPath = path.join(process.cwd(), 'src', 'lib', 'convert.vbs');

    const convertCmd = `cscript /nologo "${vbsScriptPath}" "${absSource}" "${absTarget}"`;
    console.log(`[CONVERT] Executing VBScript conversion: ${absSource} -> ${absTarget}`);
    
    const output = execSync(convertCmd, { timeout: 25000 });
    const outputStr = output.toString().trim();
    console.log('[CONVERT] VBScript output:', outputStr);

    if (outputStr.includes('Success')) {
      return true;
    }
    return false;
  } catch (err: any) {
    console.error('[CONVERT] Format conversion failed with error:', err.message);
    return false;
  }
}
