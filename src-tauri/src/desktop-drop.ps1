 $target=safePath $arg
 $source=safePath ([string]$inputData.param)
 if(!$target.PSIsContainer -or $source.PSIsContainer){finish 'Hedef olarak bir klasör, kaynak olarak bir dosya seç.'}
 if(Test-Path -LiteralPath (Join-Path $target.FullName $source.Name)){finish 'Aynı adlı bir öğe var. Bırakma durduruldu.'}
 if(([IO.DriveInfo]::new($target.Root.FullName)).AvailableFreeSpace -lt $source.Length){finish 'Hedefte yeterli boş alan yok.'}
 Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class ShellProbe {
 [ComImport,Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IShellItem {
   void BindToHandler(IntPtr binding,ref Guid handler,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out IDropTarget target);
 }
 [ComImport,Guid("00000122-0000-0000-C000-000000000046"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface IDropTarget {
   void DragEnter([MarshalAs(UnmanagedType.Interface)]System.Runtime.InteropServices.ComTypes.IDataObject data,int keys,long point,ref int effect);
   void DragOver(int keys,long point,ref int effect);
   void DragLeave();
 }
 [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=false)]
 static extern void SHCreateItemFromParsingName(string path,IntPtr context,ref Guid iid,out IShellItem item);
 public static bool Accepts(string folder,string source) {
   Guid iid=typeof(IShellItem).GUID, handler=new Guid("3981e225-f559-11d3-8e3a-00c04f6837d5"), drop=typeof(IDropTarget).GUID;
   IShellItem item;
   IDropTarget target=null;
   SHCreateItemFromParsingName(folder,IntPtr.Zero,ref iid,out item);
   try {
     item.BindToHandler(IntPtr.Zero,ref handler,ref drop,out target);
     var data=new DataObject(DataFormats.FileDrop,new string[]{source});
     int effect=1;
     target.DragEnter(data,9,0,ref effect);
     try { return (effect&1)!=0; }
     finally { target.DragLeave(); }
   } finally {
     if(target!=null)Marshal.ReleaseComObject(target);
     Marshal.ReleaseComObject(item);
   }
 }
}
'@
 if([ShellProbe]::Accepts($target.FullName,$source.FullName)){finish 'Windows bu dosyayı kopyalayarak bırakmayı kabul etti. Dosya kopyalanmadı.'}
 finish 'Windows bırakmayı reddetti. İşlem yapılmadı.'
}catch{finish 'Bırakma doğrulanamadı. Yerel yolları ve klasör izinlerini denetle.'}
