Dim objExcel, objWorkbook, objArgs, sourcePath, targetPath, formatVal
Set objArgs = WScript.Arguments
If objArgs.Count < 2 Then
    WScript.Echo "Usage: cscript convert.vbs <sourcePath> <targetPath>"
    WScript.Quit 1
End If

sourcePath = objArgs(0)
targetPath = objArgs(1)

' Detect format based on target file extension
If LCase(Right(targetPath, 4)) = ".xls" Then
    formatVal = 56 ' xlExcel8 (Excel 97-2003)
ElseIf LCase(Right(targetPath, 5)) = ".xlsx" Then
    formatVal = 51 ' xlOpenXMLWorkbook (Modern Excel)
Else
    formatVal = 51 ' Default fallback
End If

Set objExcel = CreateObject("Excel.Application")
objExcel.Visible = False
objExcel.DisplayAlerts = False

On Error Resume Next
Set objWorkbook = objExcel.Workbooks.Open(sourcePath)
If Err.Number <> 0 Then
    WScript.Echo "Error opening workbook: " & Err.Number & " - " & Err.Description
    objExcel.Quit
    WScript.Quit 1
End If

objWorkbook.CheckCompatibility = False
Err.Clear

objWorkbook.SaveAs targetPath, formatVal
If Err.Number <> 0 Then
    WScript.Echo "Error saving workbook: " & Err.Number & " - " & Err.Description
    objWorkbook.Close False
    objExcel.Quit
    WScript.Quit 1
End If

objWorkbook.Close False
objExcel.Quit
WScript.Echo "Success"
WScript.Quit 0
