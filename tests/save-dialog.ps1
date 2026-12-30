# Test only. Target the save dialog of the exact test host and a new sandbox file.
param([int]$HostId, [string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$expected = (Resolve-Path -LiteralPath 'target').Path
$file = [System.IO.Path]::GetFullPath($Destination)
if (-not $file.StartsWith("$expected\webview-test-") -or (Test-Path -LiteralPath $file)) {
    throw 'Expected a new file in the isolated test profile'
}
$owner = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $HostId)
$title = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Save a copy')
$condition = [Windows.Automation.AndCondition]::new($owner, $title)
$process = Get-Process -Id $HostId
$root = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
for ($i = 0; $i -lt 100; $i++) {
    $dialog = $root.FindFirst([Windows.Automation.TreeScope]::Children, $condition)
    if ($dialog) { break }
    Start-Sleep -Milliseconds 150
}
if (-not $dialog) { throw 'Studio save dialog did not open' }
# WebView2 exposes the native controls as UIA panes without value or invoke
# patterns. Target only the filename and Save button in this test instance.
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class StudioDialog {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr w, string text);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
}
"@
function Find-StudioDialogControl([string]$AutomationId, [string]$Class) {
    $filter = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty, $AutomationId)
    $element = $dialog.FindAll([Windows.Automation.TreeScope]::Descendants, $filter) |
        Where-Object { $_.Current.ClassName -eq $Class -and $_.Current.NativeWindowHandle } |
        Select-Object -First 1
    if ($element.Current.ClassName -ne $Class -or $element.Current.ProcessId -ne $HostId -or -not $element.Current.NativeWindowHandle) {
        throw "Missing $Class in the Studio file dialog"
    }
    [IntPtr]$element.Current.NativeWindowHandle
}
$field = Find-StudioDialogControl '1001' 'Edit'
$button = Find-StudioDialogControl '1' 'Button'
if ([StudioDialog]::SendMessage($field, 0x000c, [IntPtr]::Zero, $file) -eq [IntPtr]::Zero) { throw 'Failed to set file name' }
if (-not [StudioDialog]::PostMessage($button, 0x00f5, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Failed to save' }
