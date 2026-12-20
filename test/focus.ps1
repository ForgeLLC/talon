Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class TalonFocus {
[DllImport("user32.dll")]public static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);

[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int cmd);
[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,System.Text.StringBuilder b,int size);
}
'@
function Test-TalonFocus{
$sb=New-Object System.Text.StringBuilder 720
$null=[TalonFocus]::GetWindowText([TalonFocus]::GetForegroundWindow(),$sb,720)
$sb.ToString().Contains("Talon Yerel Deneme")
}
$p=Get-Process chrome|Where-Object MainWindowTitle -like "*Talon Yerel Deneme*" | Select-Object -First 1
if(!$p){throw "Test penceresi bulunamadı."}
if(!(Test-TalonFocus)){
$null=[TalonFocus]::ShowWindow($p.MainWindowHandle,9)
$null=[TalonFocus]::ShowWindow($p.MainWindowHandle,3)
$null=[TalonFocus]::SetWindowPos($p.MainWindowHandle,[IntPtr](-1),0,0,0,0,3)
$null=[TalonFocus]::SetWindowPos($p.MainWindowHandle,[IntPtr](-2),0,0,0,0,3)
$null=(New-Object -ComObject WScript.Shell).AppActivate($p.Id)
$null=[TalonFocus]::SetForegroundWindow($p.MainWindowHandle)
Start-Sleep -Milliseconds 250
}
if(!(Test-TalonFocus)){
Add-Type -AssemblyName UIAutomationClient
$root=[System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
$condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Document)
$doc=$root.FindFirst([System.Windows.Automation.TreeScope]::Descendants,$condition)
if($doc){$doc.SetFocus()}
Start-Sleep -Milliseconds 250
}
if(!(Test-TalonFocus)){
$h=[TalonFocus]::GetForegroundWindow()
$active=Get-Process | Where-Object MainWindowHandle -eq $h | Select-Object -First 1 -ExpandProperty ProcessName
throw "Test penceresi odakta değil. $active"
}



