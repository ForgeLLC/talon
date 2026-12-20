Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class TalonInput {
 [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Info info);
 [StructLayout(LayoutKind.Sequential)]struct Info{public uint size,time;}
 public static bool Same(uint copy,uint input){
   var v=new Info{size=8};
   return copy!=0 && GetLastInputInfo(ref v) && v.time==input && GetClipboardSequenceNumber()==copy;
 }
}
'@
function checkIntervention{
 if(!$inputData.mark -or ![TalonInput]::Same($inputData.mark[0],$inputData.mark[1])){finish 'Yeni giriş veya kopyalama algılandı. İşlem gönderilmedi.'}
}
