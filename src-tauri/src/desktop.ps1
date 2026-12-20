$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
function finish($msg,$rows=@()){
  $result=@{note=$msg;rows=@($rows|Select-Object -First 300)}
  if($op -eq 'restart'){$result.blocked=[bool]$blocked}
  if($op -eq 'controls' -and $root){
	try{
	  $v=$p.MainModule.FileVersionInfo.FileVersion
	  if($v){
		$active=@($rows|Where-Object enabled)
		$caps=@('Oku','Düzenle','Kaydet','Dışa aktar')
		$labels=@($active|ForEach-Object {$_.name.Replace('&','').Trim()})+@([NativeDesk]::Menus($h))
		$flags=@($rows.Count,('Edit' -in $active.role),($labels -match '^(?:farklı kaydet|kaydet|save|tümünü kaydet|kopyasını kaydet)\b'),($labels -match '^(?:export|dışa aktar|farklı dışa aktar)\b'))
		$result.summary=(0..3|ForEach-Object {$caps[$_]+$(if($flags[$_]){' bulundu'}else{' belirsiz'})}) -join ' · '
		$result.app=$p.ProcessName;$result.version=$v
	  }
	}catch{}
  }
  [Console]::Write((ConvertTo-Json -InputObject $result -Depth 5 -Compress))
  exit 0
}
function item($id,$name,$details=''){
  @{id=[string]$id;name=([string]$name -replace '[\p{C}]',' ').Trim();details=[string]$details}
}
function safePath($path) {
  if($path -notmatch '^[A-Za-z]:\\[^:*?"<>|/]+$' -or $path -match '\\\.\.?(\\|$)' -or ([IO.DriveInfo]::new($path.Substring(0,3))).DriveType -ne 'Fixed'){finish 'Yerel sabit diskte tam yol gerekli.'}
  $f=Get-Item -LiteralPath $path
  for($node=$f;$node;$node=$(if($node.PSIsContainer){$node.Parent}else{$node.Directory})){
	if($node.Attributes -band 1024){finish 'Bağlantılı yol desteklenmiyor.'}
  }
  $f
}
try {
 $inputData=[Console]::In.ReadToEnd()|ConvertFrom-Json
 $op=$inputData.op
 $arg=[string]$inputData.arg
 $owner=$inputData.owner
 # desktop-tools
 switch($op){
 'settings' {
	if($arg -notin @('bluetooth','display','sound','apps-volume','printers','startupapps','windowsupdate','network','privacy-microphone','storagesense','multitasking')){finish 'Geçersiz ayar.'}
	Start-Process -FilePath ('ms-settings:'+$arg)
	finish 'Windows ayarı açıldı.'
 }
 'store' {
	$rows=Get-StartApps|Where-Object {$_.AppID -match '^[\w.-]+_[\w]+![\w.-]+$'}|ForEach-Object {item $_.AppID $_.Name $_.AppID}
	finish 'Mağaza ve diğer paketli uygulamalar' $rows
 }
 'launch' {
	if($arg -notmatch '^[\w.-]+_[\w]+![\w.-]+$' -or $arg -notin (Get-StartApps).AppID){finish 'Kayıtlı paket bulunamadı.'}
	Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList ('shell:AppsFolder\'+$arg)
	finish 'Kayıtlı pakete açma isteği iletildi.'
 }
 'open' {
	$f=safePath $arg
	if($f.PSIsContainer -or $f.Extension -notin @('.txt','.png','.jpg','.jpeg','.pdf','.docx','.xlsx','.pptx','.bmp','.webp','.wav','.mp3','.mp4')){finish 'Bu dosya türü için açma izni yok.'}
	Start-Process -FilePath $f.FullName -Verb Open
	finish 'Varsayılan uygulamaya açma isteği iletildi.'
 }
 'folder' {
	$f=safePath $arg
	if(!$f.PSIsContainer){finish 'Klasör seçilmeli.'}
	$acl=$f.GetAccessControl()
	$who=[Security.Principal.WindowsIdentity]::GetCurrent()
	$ids=@($who.User.Value)+@($who.Groups|ForEach-Object {$_.Value})
	$rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])|Where-Object {$_.IdentityReference.Value -in $ids -and ($_.FileSystemRights -band 2) -and !($_.PropagationFlags -band 2)})
	if(!$rules.Count -or 'Deny' -in $rules.AccessControlType){finish 'Dosya ekleme izni doğrulanamadı. Sürüklemeyi durdur.'}
	finish 'Klasörün erişim kuralları dosya eklemeye izin veriyor. Uygulama içi bırakma ayrıca doğrulanmalı.'
 }
 'printers' {
	Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class JobOptions {
 [DllImport("winspool.drv",CharSet=CharSet.Unicode)] static extern bool OpenPrinter(string name,out IntPtr h,IntPtr defaults);
 [DllImport("winspool.drv")] static extern bool ClosePrinter(IntPtr h);
 [DllImport("winspool.drv",CharSet=CharSet.Unicode)] static extern bool GetJob(IntPtr h,int id,int level,IntPtr data,int size,out int needed);
 public static string Read(string printer,int id) {
   IntPtr h;
   if(!OpenPrinter(printer,out h,IntPtr.Zero))return "";
   try {
	 int needed;
	 GetJob(h,id,2,IntPtr.Zero,0,out needed);
	 if(needed<12*IntPtr.Size||needed>1048576)return "";
	 IntPtr data=Marshal.AllocHGlobal(needed);
	 try{
	   int size=needed;
	   if(!GetJob(h,id,2,data,size,out needed)||Marshal.ReadInt32(data)!=id)return "";
	   IntPtr mode=Marshal.ReadIntPtr(data,10*IntPtr.Size);
	   long offset=mode.ToInt64()-data.ToInt64();
	   return offset>=0&&offset<=size-166?Describe(mode):"";
	 }finally{Marshal.FreeHGlobal(data);}
   }finally{ClosePrinter(h);}
 }
 public static string Describe(IntPtr mode){
   if(Marshal.ReadInt16(mode,68)<166)return "";
   int fields=Marshal.ReadInt32(mode,72);
   string paper="belirsiz",copies="belirsiz",color="belirsiz";
   if((fields&2)!=0)paper=((System.Drawing.Printing.PaperKind)Marshal.ReadInt16(mode,78)).ToString();
   if((fields&65536)!=0){
	 var name=Marshal.PtrToStringUni(IntPtr.Add(mode,102),32).Split((char)0)[0].Trim();
	 if(name.Length>0)paper=name;
   }
   if((fields&256)!=0)copies=Marshal.ReadInt16(mode,86).ToString();
   if((fields&2048)!=0){
	 var value=Marshal.ReadInt16(mode,92);
	 color=value==1?"Tek renk":value==2?"Renkli":"belirsiz";
   }
   return "Kâğıt "+paper+" · Renk "+color+" · Kopya "+copies;
 }
}
'@ -ReferencedAssemblies System.Drawing
	$rows=foreach($p in Get-Printer){
	   $cfg=Get-PrintConfiguration -PrinterName $p.Name -ErrorAction SilentlyContinue
	   $copies='sürücü bildirmedi'
	   $paper=$cfg.PaperSize
	   $color=$cfg.Color
	   try{
		 Add-Type -AssemblyName System.Drawing
		 $defaults=[Drawing.Printing.PrinterSettings]::new()
		 $defaults.PrinterName=$p.Name
		 if($defaults.IsValid){
		   if($defaults.Copies -gt 0){$copies=$defaults.Copies}
		   if(!$paper){$paper=$defaults.DefaultPageSettings.PaperSize.PaperName}
		   if($null -eq $color){$color=$defaults.DefaultPageSettings.Color}
		 }
	   }catch{}

	   try{
		 $ticket=[xml]$cfg.PrintTicketXML
		 $value=$ticket.SelectSingleNode("//*[local-name()='ParameterInit' and contains(@name,'JobCopiesAllDocuments')]/*[local-name()='Value']").InnerText
		 if($value -match '^[1-9]\d*$'){$copies=$value}
	   }catch{}
	   item '' $p.Name ("Kağıt $paper · Renk $color · Kopya $copies · $($p.PrinterStatus)")
	   foreach($job in Get-PrintJob -PrinterName $p.Name -ErrorAction SilentlyContinue){
		 $options=[JobOptions]::Read($p.Name,$job.ID)
		 if(!$options){$options='İş ayarları okunamadı'}
		 item ($p.Name+'|'+$job.ID+'|'+$job.SubmittedTime.Ticks) $job.DocumentName ("$($p.Name) · $($job.JobStatus) · $($job.TotalPages) sayfa · "+$options)
	   }
	}
	finish 'Yazıcı varsayılanları ve kuyruktaki işlere ait sürücü ayarları. Uygulama tercihleri farklı olabilir.' $rows
 }
 'retry' {
	$chosenPrinter=''
	$rows=foreach($p in Get-Printer){foreach($j in Get-PrintJob -PrinterName $p.Name -ErrorAction SilentlyContinue){
	   if(($p.Name+'|'+$j.ID+'|'+$j.SubmittedTime.Ticks) -ceq $arg -and [string]$j.JobStatus -match 'Error|Blocked|Offline|PaperOut|UserIntervention'){ $chosenPrinter=$p.Name;$j }
	}}
	if(@($rows).Count -ne 1){finish 'İş kayboldu veya hata durumunda değil.'}
	$rows|Restart-PrintJob
	Start-Sleep -Milliseconds 450
	$updated=Get-PrintJob -PrinterName $chosenPrinter -ID $rows.ID -ErrorAction SilentlyContinue
	if(!$updated -or $updated.SubmittedTime.Ticks -ne $rows.SubmittedTime.Ticks){finish 'Sonuç belirsiz. İş artık aynı kimlikle kuyrukta yok.'}
	if([string]$updated.JobStatus -match 'Error|Blocked|Offline|PaperOut|UserIntervention'){finish 'Sonuç belirsiz. Yazıcı hâlâ hata bildiriyor.'}
	finish ("İş yeniden denendi · "+$updated.JobStatus)
 }
 'startup' {
   $entries=Get-CimInstance Win32_StartupCommand
   $byName=@{}
   $impacts=Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-Diagnostics-Performance/Operational';Id=101} -MaxEvents 20 -ErrorAction SilentlyContinue|ForEach-Object {
	 $xml=[xml]$_.ToXml()
	 $data=@{}
	 foreach($e in $xml.Event.EventData.Data){$data[$e.Name]=$e.'#text'}
	 if($data.Name){
	   $key=[IO.Path]::GetFileNameWithoutExtension($data.Name)
	   if(!$byName.ContainsKey($key)){$byName[$key]=$data.DegradationTime}
	 }
	 item '' $data.Name ("Açılış gecikmesi · $($data.DegradationTime) ms · $($_.TimeCreated)")
   }
   $rows=foreach($entry in $entries){
	 $delay='Gecikme verisi yok'
	 $app=$entry.Name
	 if($entry.Command -match '^\s*"?([^"]+?\.exe)(?:"|\s|$)'){$app=[IO.Path]::GetFileNameWithoutExtension($Matches[1])}
	 if($byName.ContainsKey($app)){$delay="Son gecikme · $($byName[$app]) ms"}
	 item '' $entry.Name ($entry.Location+' · '+$delay)
   }
   finish 'Başlangıç girdileri ve varsa Windows gecikme olayları' (@($rows)+@($impacts))
 }
 'performance' {
   $all=Get-CimInstance Win32_PerfFormattedData_PerfProc_Process|Where-Object {$_.IDProcess}
   $rows=foreach($field in 'PercentProcessorTime','WorkingSetPrivate','IODataBytesPersec'){
	  foreach($p in $all|Sort-Object $field -Descending|Select-Object -First 4){
		$label=switch($field){
		 'PercentProcessorTime' {"CPU · $([Math]::Round($p.$field/[Environment]::ProcessorCount,1)) %"}
		 'WorkingSetPrivate' {"Bellek · $([Math]::Round($p.$field/1MB)) MiB"}
		 default {"G/Ç · $([Math]::Round($p.$field/1MB,2)) MiB/sn"}
		}
		item '' ($p.Name+' · '+$p.IDProcess) $label
	  }
   }
   $diskRows=@()
   $diskNote="İşlem bazında disk sayacı kullanılamıyor."
   try{
	 $samples=@(foreach($proc in [Windows.System.Diagnostics.ProcessDiagnosticInfo,Windows.System.Diagnostics,ContentType=WindowsRuntime]::GetForProcesses()){
	   try{
		 if(!$proc.ProcessId -or $proc.ProcessId -eq $owner){continue}
		 $usage=$proc.DiskUsage
		 $report=$usage.GetReport()
		 if($report){[pscustomobject]@{name=$proc.ExecutableFileName;id=$proc.ProcessId;usage=$usage;r=[double]$report.BytesReadCount;w=[double]$report.BytesWrittenCount;time=[Diagnostics.Stopwatch]::StartNew()}}
	   }catch{}
	 })
	 if($samples.Count){
	   Start-Sleep -Milliseconds 850
	   $rates=@(foreach($sample in $samples){
		 try{
		   $report=$sample.usage.GetReport()
		   if(!$report){continue}
		   $elapsed=$sample.time.Elapsed.TotalSeconds
		   $r=([double]$report.BytesReadCount-$sample.r)/$elapsed
		   $w=([double]$report.BytesWrittenCount-$sample.w)/$elapsed
		   if($r -ge 0 -and $w -ge 0){
			 [pscustomobject]@{rate=$r+$w;row=(item '' ($sample.name+' · '+$sample.id) ("Disk · Okuma $([Math]::Round($r/1KB,1)) KiB/sn · Yazma $([Math]::Round($w/1KB,1)) KiB/sn"))}
		   }
		 }catch{}
	   })
	   if($rates.Count){
		 $diskRows=@($rates|Where-Object rate -gt 0|Sort-Object rate -Descending|Select-Object -First 4 -ExpandProperty row)
		 $diskNote="Windows disk raporu · $($rates.Count) süreç."
		 if(!$diskRows.Count){$diskNote+=' Örnek aralığında hareket yok.'}
	   }
	 }
   }catch{}
   $drives=foreach($d in Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -ErrorAction SilentlyContinue|Where-Object Name -ne '_Total'){
	 item '' ('Disk · '+$d.Name) ("Okuma $([math]::Round($d.DiskReadBytesPersec/1MB,2)) MiB/sn · Yazma $([math]::Round($d.DiskWriteBytesPersec/1MB,2)) MiB/sn · Kuyruk $($d.CurrentDiskQueueLength)")
   }
   finish ($diskNote+' Genel G/Ç satırları ağ ve aygıtları da içerir.') (@($diskRows)+@($rows)+@($drives))
 }
 'restart' {
   Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class PendingText {
 delegate bool Visit(IntPtr w, IntPtr data);
 [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr w,Visit callback,IntPtr data);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr w,StringBuilder b,int n);
 [DllImport("user32.dll")]static extern IntPtr SendMessageTimeoutW(IntPtr h,uint m,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
 public static bool Modified(IntPtr root){
	bool modified=false;
	int count=0;
	var clock=System.Diagnostics.Stopwatch.StartNew();
	EnumChildWindows(root,delegate(IntPtr h,IntPtr unused){
	  if(++count>200 || clock.ElapsedMilliseconds>120) return false;
	  var name=new StringBuilder(100);
	  if(GetClassName(h,name,name.Capacity)==0)return true;
	  var value=name.ToString().ToUpperInvariant();
	  if(value=="EDIT" || value.StartsWith("RICHEDIT") || value.StartsWith("WINDOWSFORMS10.EDIT.")){
		IntPtr result;
		modified=SendMessageTimeoutW(h,184,IntPtr.Zero,IntPtr.Zero,2,40,out result)!=IntPtr.Zero && result!=IntPtr.Zero;
	  }
	  return !modified;
	},IntPtr.Zero);
	return modified;
 }
}
'@
   $rows=foreach($p in Get-Process|Where-Object {[IntPtr]::Zero -ne $_.MainWindowHandle -and $_.Id -ne $owner}){
	  item '' $p.ProcessName $(if(!$p.Responding){'Pencere yanıt vermiyor'}elseif([PendingText]::Modified($p.MainWindowHandle)){'Kaydedilmemiş düzenleme işareti'}elseif($p.MainWindowTitle -match '\*|unsaved|kaydedilme'){ 'Kaydedilmemiş olabilir' }else{'Açık pencere'})
   }
   $rows=@($rows)+@(foreach($office in 'WINWORD','EXCEL','POWERPNT'){
	  if($office -notin $rows.name){continue}
	  $product,$collection=switch($office){
		WINWORD {'Word';'Documents'}
		EXCEL {'Excel';'Workbooks'}
		POWERPNT {'PowerPoint';'Presentations'}
	  }
	  try{
		$app=[Runtime.InteropServices.Marshal]::GetActiveObject($product+'.Application')
		$docs=$app.$collection
		if($null -eq $docs -or $docs.Count -gt 200){throw 'limit'}
		$modified=0
		foreach($doc in $docs){
		   $saved=$doc.Saved
		   if($null -eq $saved){throw 'unknown'}
		   if(!$saved){$modified++}
		}
		if($modified){item '' $product ("Kaydedilmemiş belge · "+$modified)}
	  }catch{item '' $product 'Kaydedilmemiş belgeler denetlenemedi.'}
   })
   $jobs=try{Get-BitsTransfer -ErrorAction Stop|Where-Object {$_.JobState -notin 'Acknowledged','Cancelled'}|ForEach-Object {item '' 'Aktarım' $_.DisplayName}}catch{item '' 'Aktarım' 'BITS denetlenemedi.'}
   $printing=try{Get-CimInstance Win32_PrintJob -ErrorAction Stop|ForEach-Object {item '' 'Yazıcı işi' $_.JobStatus}}catch{item '' 'Yazıcı işi' 'Kuyruk denetlenemedi.'}
   $blocked=@($rows|Where-Object {$_.details -match 'Kaydedilmemiş|yanıt vermiyor'}).Count+@($jobs|Where-Object {$_}).Count+@($printing|Where-Object {$_}).Count
   $resultNote=if($blocked){"Yeniden başlatmayı ertele · $blocked olası engel var."}else{'Açık pencerelerde kaydedilmemiş içeriği ayrıca doğrula.'}
   finish $resultNote (@($jobs)+@($printing)+@($rows))
 }
 'usb' {
   $rows=Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2'|ForEach-Object {item ($_.DeviceID+'|'+$_.VolumeSerialNumber) $_.DeviceID $_.VolumeName}
   finish 'Çıkarılabilir birimler' $rows
 }
 {$_ -in 'locks','eject'} {
   $disk=Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2'|Where-Object {($_.DeviceID+'|'+$_.VolumeSerialNumber) -ceq $arg -and $_.VolumeSerialNumber}
   if(!$disk){finish 'Birim değişmiş.'}
   Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class LockOwner {
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
 struct Entry {
  public int pid; public System.Runtime.InteropServices.ComTypes.FILETIME start;
  [MarshalAs(UnmanagedType.ByValTStr,SizeConst=256)]public string name;
  [MarshalAs(UnmanagedType.ByValTStr,SizeConst=64)] public string service;
  public int kind,status,session,restartable;
 }
 [DllImport("rstrtmgr.dll",CharSet=CharSet.Unicode)]static extern int RmStartSession(out uint handle,int flags,StringBuilder key);
 [DllImport("rstrtmgr.dll",CharSet=CharSet.Unicode)]static extern int RmRegisterResources(uint handle,uint count,string[] files,int apps,IntPtr procs,int services,IntPtr names);
 [DllImport("rstrtmgr.dll")]static extern int RmGetList(uint handle,out uint needed,ref uint count,[Out]Entry[] data,ref uint reasons);
 [DllImport("rstrtmgr.dll")]static extern int RmEndSession(uint handle);
 public static string ForFile(string path){
  uint session;
  const string unknown="Kilit sahibi bilinmiyor";
  if(RmStartSession(out session,0,new StringBuilder(33))!=0)return unknown;
  try{
   if(RmRegisterResources(session,1,new[]{path},0,IntPtr.Zero,0,IntPtr.Zero)!=0)return unknown;
   uint count=32,needed,reasons=0;
   var entries=new Entry[count];
   if(RmGetList(session,out needed,ref count,entries,ref reasons)!=0||count==0)return unknown;
   List<string> list=new List<string>();
   for(int i=0;i<count;i++)list.Add(entries[i].name+" (PID "+entries[i].pid+")");
   return string.Join(", ",list);
  }finally{RmEndSession(session);}
 }
}
'@
   $dir=[IO.DirectoryInfo]::new($disk.DeviceID+'\')
   $stack=[Collections.Generic.Stack[IO.DirectoryInfo]]::new()
   $stack.Push($dir)
   $checked=0;$skipped=0;$finished=$true
   $watch=[Diagnostics.Stopwatch]::StartNew()
   $locked=[Collections.Generic.List[object]]::new()
   :scanFiles while($stack.Count){
	 try{
	   foreach($file in $stack.Pop().EnumerateFileSystemInfos()){
		 if(++$checked -gt 20000 -or $watch.Elapsed.TotalSeconds -gt 15 -or $locked.Count -ge 25){$finished=$false;break scanFiles}
		 if($file.Attributes -band 5120){$skipped++;continue}
		 if($file.Attributes -band 16){$stack.Push($file);continue}
		 try{
		   $stream=$file.Open([IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
		   $stream.Dispose()
		 }catch{
		   if(($_.Exception.GetBaseException().HResult -band 65535) -in 32,33){
			 $locked.Add((item '' $file.FullName ([LockOwner]::ForFile($file.FullName))))
		   }else{$skipped++}
		 }
	   }
	 }catch{$skipped++}
   }
   $note="$checked öğe tarandı · $skipped atlandı."
   if(!$finished){$note+=' Tarama sınıra ulaştı.'}
   if($locked.Count){finish ("Kullanılan dosyaları kapatıp yeniden dene. "+$note) $locked.ToArray()}
   if($op -eq 'locks'){finish ("Taranan dosyalarda kilit saptanmadı. "+$note)}
   if(!$finished){finish 'Dosya taraması tamamlanmadı. Windows güvenli çıkarma menüsünü kullan.'}
   1..3 | ForEach-Object {
	  $stat=Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk|Where-Object {$_.Name -eq $disk.DeviceID}
	  if(!$stat -or $stat.DiskWritesPersec -or $stat.CurrentDiskQueueLength){finish 'G/Ç bekliyor veya durum bilinmiyor. Daha sonra dene.'}
	  Start-Sleep -Milliseconds 1100
   }
   $shell=New-Object -ComObject Shell.Application
   $diskItem=$shell.Namespace(17).ParseName($disk.DeviceID)
   if(!$diskItem){finish 'Birim değişmiş.'}
   $again=Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2'|Where-Object {($_.DeviceID+'|'+$_.VolumeSerialNumber) -ceq $arg}
   if(!$again){finish 'Birim değişmiş.'}
   $diskItem.InvokeVerb('Eject')
   foreach($attempt in 1..4){
	 Start-Sleep -Milliseconds 600
	 $remaining=Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2' -ErrorAction Stop|Where-Object {($_.DeviceID+'|'+$_.VolumeSerialNumber) -ceq $arg}
	 if(!$remaining){finish 'Seçili birim artık bağlı değil. Windows bildirimini doğrula.'}
   }
   finish 'Sonuç belirsiz. Aygıt hâlâ bağlı. Çıkarmadan önce kilitleri ve Windows bildirimini kontrol et.'
 }
 'disk' {
   $base=safePath $arg
   if(!$base.PSIsContainer){finish 'Bir klasör belirt.'}
   $count=0;$skipped=0;[long]$estimate=0;$cutoff=(Get-Date).AddDays(-30)
   $rows=foreach($f in Get-ChildItem -LiteralPath $base.FullName -Directory -ErrorAction Stop){
	  if($f.Attributes -band 1024){continue}
	  $q=New-Object System.Collections.Stack
	  $q.Push($f)
	  [long]$size=0
	  [long]$temp=0
	  while($q.Count){
		 try{foreach($file in $q.Pop().EnumerateFileSystemInfos()){
			if(++$count -gt 50000){finish '50.000 öğe sınırı aşıldı. Daha küçük klasör seç.'}
			if($file.Attributes -band 1024){continue}
			if($file.Attributes -band 16){$q.Push($file);continue}
			$size+=$file.Length
			if($file.Extension -in '.tmp','.temp','.dmp' -and $file.LastWriteTime -lt $cutoff -and !($file.Attributes -band 4096)){$temp+=$file.Length}
		 }}catch{$skipped++}
	  }
	  $estimate+=$temp
	  @{id=$f.FullName;name=$f.Name;bytes=$size;details="$([Math]::Round($size/1MB,1)) MiB · eski geçici dosya $([Math]::Round($temp/1MB,1)) MiB"}
   }
   finish "Tahmini aday $([Math]::Round($estimate/1MB,2)) MiB · $skipped okunamayan klasör. 30 günden eski TMP, TEMP ve DMP dosyaları. Silme yapılmaz. İkinci ölçümde büyüme sırası." ($rows|Sort-Object { $_.bytes } -Descending)
 }
 }

 if($op -in 'sessions','volume','route'){
 Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
[ComImport,Guid("bcde0395-e52f-467c-8e3d-c4579291692e")] class Devices{}
[ComImport,Guid("a95664d2-9614-4f35-a746-de8db63617e6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevices {void Enumerate(int flow,uint mask,out IOutputs outputs);void Default(int flow,int role,out IDevice d);}
[ComImport,Guid("d666063f-1587-4e43-81f1-b948e807363f"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice {void Activate(ref Guid g,int ctx,IntPtr data,[MarshalAs(UnmanagedType.IUnknown)]out object obj);void Properties();void Id([MarshalAs(UnmanagedType.LPWStr)]out string id);}
[ComImport,Guid("0bd7a1be-7a1a-44db-8397-cc5392387b5e"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IOutputs {void Count(out int n);void At(int i,out IDevice d);}
[ComImport,Guid("ab3d4648-e242-459f-b02f-541c70306324"),InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
interface IRoute {
void A();void B();void C();void D();void E();void F();void G();void H();void I();void J();void K();void L();void M();void N();void O();void P();void Q();void R();void S();
void Set(uint pid,int flow,int role,IntPtr path);
void Get(uint pid,int flow,int role,[MarshalAs(UnmanagedType.HString)]out string path);
}

[ComImport,Guid("77aa99a0-1bd6-484f-8bc7-2c654c9a9b6f"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessions {void A();void B();void All(out IListAudio sessions);}
[ComImport,Guid("e2f5bb11-0570-40ca-acdd-3aa01277dee8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IListAudio {void Count(out int n);void At(int index,[MarshalAs(UnmanagedType.IUnknown)]out object session);}
[ComImport,Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IControl {void A();void B();void C();void D();void E();void F();void G();void H();void I();void J();void K();void Pid(out int id);}
[ComImport,Guid("87ce5498-68d6-44e5-9215-6da47ef883d8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ILevel {void Set(float value,ref Guid guid);void Get(out float value);}
public class VolumeDesk {
 public static List<string> Names=new List<string>();
 [DllImport("combase.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]static extern int WindowsCreateString(string value,int n,out IntPtr h);
 [DllImport("combase.dll")]static extern int WindowsDeleteString(IntPtr h);
 [DllImport("combase.dll")]static extern int RoGetActivationFactory(IntPtr name,ref Guid iid,[MarshalAs(UnmanagedType.IUnknown)]out object obj);
 static IntPtr Handle(string value){
  IntPtr ptr;Marshal.ThrowExceptionForHR(WindowsCreateString(value,value.Length,out ptr));return ptr;
 }
 static IRoute Policy(){
  IntPtr h=Handle("Windows.Media.Internal.AudioPolicyConfig");
  try{Guid iid=typeof(IRoute).GUID;object obj;Marshal.ThrowExceptionForHR(RoGetActivationFactory(h,ref iid,out obj));return (IRoute)obj;}
  finally{WindowsDeleteString(h);}
 }
 public static string Current(uint pid,int role){string path;Policy().Get(pid,0,role,out path);return path??"";}
 public static bool Route(uint pid,string id){
  if(!Names.Contains(id)&&id!="default")return false;
  string path=id=="default"?"":@"\\?\SWD#MMDEVAPI#"+id+"#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
  IRoute policy=Policy();
  IntPtr h=Handle(path);
  try{foreach(int role in new int[]{1,0}){policy.Set(pid,0,role,h);if(!String.Equals(path,Current(pid,role),StringComparison.OrdinalIgnoreCase))return false;}return true;}
  finally{WindowsDeleteString(h);}
 }

  public static Dictionary<int,int> Read(int target,int percent){
   Dictionary<int,int> levels=new Dictionary<int,int>();
   IOutputs outputs;((IDevices)new Devices()).Enumerate(0,1,out outputs);int n;outputs.Count(out n);
   for(int j=0;j<n;j++){
   IDevice device; outputs.At(j,out device);string output;device.Id(out output);Names.Add(output);

   Guid g=typeof(ISessions).GUID;object manager;device.Activate(ref g,23,IntPtr.Zero,out manager);
   IListAudio list;((ISessions)manager).All(out list);int count;list.Count(out count);
   for(int i=0;i<count;i++){
	 object session;list.At(i,out session);int id;((IControl)session).Pid(out id);
	 if(id<=0)continue;
	 var level=(ILevel)session;
	 if(target==id && percent>=0 && percent<=100){Guid context=Guid.Empty;level.Set(percent/100f,ref context);}
	 float value;level.Get(out value);levels[id]=(int)Math.Round(value*100);
   }
   }
   return levels;
  }
}
'@
 $target=0
 if($op -eq 'volume'){
   $target=[int]($arg.Split('|')[0])
   $proc=Get-Process -Id $target
   if("$target|$($proc.StartTime.Ticks)" -ne $arg -or $inputData.param -notmatch '^([0-9]{1,2}|100)$'){finish 'Oturum değişti.'}
 }
 $levels=[VolumeDesk]::Read($target,$(if($target){[int]$inputData.param}else{0}))
 if($op -eq 'route'){
  $target=[int]($arg.Split('|')[0])
  $proc=Get-Process -Id $target
  if(!$levels.ContainsKey($target) -or "$target|$($proc.StartTime.Ticks)" -cne $arg){finish 'Ses oturumu değişti.'}
  try{
   if([VolumeDesk]::Route($target,[string]$inputData.param)){finish 'Çıkış tercihi kaydedildi ve doğrulandı. Gerekirse oynatmayı yeniden başlat.'}
  }catch{}
  finish 'Çıkış tercihi belirsiz. Windows ses karıştırıcısından doğrula.'
 }
 $outputs=foreach($id in [VolumeDesk]::Names){
   $key='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\'+($id -replace '^\{0\.0\.0\.00000000\}\.','')+'\Properties'
   $title=(Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue).'{a45c254e-df1c-4efd-8020-67d146a850e0},14'
   if(!$title){$title=(Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue).'{a45c254e-df1c-4efd-8020-67d146a850e0},2'}
   if(!$title){$title=$id}
   $entry=item $id $title 'Ses çıkışı'
   $entry.role='Output'
   $entry
 }
 $rows=foreach($session in $levels.GetEnumerator()){
   $proc=Get-Process -Id $session.Key -ErrorAction SilentlyContinue
   if($proc -and $proc.StartTime){
	 $choice='Varsayılan'
	 try{
	   $preferred=[VolumeDesk]::Current($proc.Id,1)
	   if($preferred){$choice='Bağlı olmayan çıkış';foreach($d in $outputs){if($preferred.Contains($d.id)){$choice=$d.name}}}
	 }catch{$choice='Tercih okunamadı'}
	 item "$($proc.Id)|$($proc.StartTime.Ticks)" $proc.ProcessName ("Ses %"+$session.Value+" · "+$choice)
   }
 }
 finish 'Etkin çıkışlardaki uygulamalar. Yönlendirme seçilen uygulamanın Windows tercihini değiştirir.' (@($outputs)+@($rows))
 }

 finish 'Windows komutu bulunamadı.'
}catch{finish 'Windows bu işlemi tamamlayamadı. Hedef, erişim ve aygıt durumunu kontrol et.'}
# window-tools
	Add-Type -AssemblyName System.Windows.Forms,UIAutomationClient,UIAutomationTypes,WindowsBase
	Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Windows.Forms;
public static class NativeDesk{
	[DllImport("user32.dll")]static extern IntPtr GetMenu(IntPtr w);
	[DllImport("user32.dll")]static extern IntPtr GetSubMenu(IntPtr m,int i);
	[DllImport("user32.dll")]static extern int GetMenuItemCount(IntPtr m);
	[DllImport("user32.dll")]static extern uint GetMenuState(IntPtr m,uint i,uint flags);
	[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetMenuString(IntPtr m,uint i,System.Text.StringBuilder b,int size,uint flags);
	public static string[] Menus(IntPtr w){
	var list=new System.Collections.Generic.List<string>();
	var queue=new System.Collections.Generic.Queue<IntPtr>();
	queue.Enqueue(GetMenu(w));
	int budget=400;
	while(queue.Count>0&&budget>0){
	var m=queue.Dequeue();
	if(m==IntPtr.Zero)continue;
	int count=GetMenuItemCount(m);
	for(uint i=0;i<count && budget-- > 0;i++){
	if((GetMenuState(m,i,1024)&3)!=0)continue;
	var b=new System.Text.StringBuilder(128);
	if(GetMenuString(m,i,b,128,1024)>0)list.Add(b.ToString().Replace("&","").Trim());
	queue.Enqueue(GetSubMenu(m,(int)i));
	}
	}
	return list.ToArray();
	}
	[DllImport("user32.dll",EntryPoint="SendMessageTimeoutW")]static extern IntPtr SendFocus(IntPtr w,int msg,IntPtr target,IntPtr flag,int flags,int ms,out IntPtr res);
	public static bool Focus(IntPtr w,IntPtr root){
	IntPtr res;
	return Edit(w)&&GetAncestor(w,2)==root&&ProcessId(w)==ProcessId(root)&&SendFocus(root,40,w,new IntPtr(1),2,500,out res)!=IntPtr.Zero;
	}
	[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr w,System.Text.StringBuilder n,int len);
	[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern IntPtr SendMessageTimeout(IntPtr w,int msg,int len,System.Text.StringBuilder data,int flags,int ms,out IntPtr res);
	public static int Press(IntPtr w,IntPtr root,string label){
	var name=new System.Text.StringBuilder(128);
	if(w==IntPtr.Zero||GetClassName(w,name,128)==0)return 0;
	string cls=name.ToString().ToUpperInvariant();
	if((cls!="BUTTON"&&!cls.StartsWith("WINDOWSFORMS10.BUTTON."))||(GetWindowLongW(w,-16)&15)>1)return 0;
	var text=new System.Text.StringBuilder(512);
	IntPtr result;
	if(String.IsNullOrEmpty(label)||label.Length>500||SendMessageTimeout(w,13,512,text,2,250,out result)==IntPtr.Zero||text.ToString()!=label)return 0;
	if(GetAncestor(w,2)!=root||ProcessId(w)!=ProcessId(root)||GetForegroundWindow()!=root||(GetWindowLongW(w,-16)&0x18000000)!=0x10000000)return -2;
	return SendFocus(w,245,IntPtr.Zero,IntPtr.Zero,2,600,out result)==IntPtr.Zero?-1:1;
	}
	public static bool Edit(IntPtr w){
	var n=new System.Text.StringBuilder(128);
	if(w==IntPtr.Zero || GetClassName(w,n,128)==0)return false;
	string s=n.ToString().ToUpperInvariant();
	return s=="EDIT"||s.StartsWith("WINDOWSFORMS10.EDIT.");
	}
	[StructLayout(LayoutKind.Sequential)]struct GuiThread {
	public int size,flags;
	public IntPtr active,focus,capture,menu,move,caret;
	public int left,top,right,bottom;
	}
	[DllImport("user32.dll")]static extern bool GetGUIThreadInfo(int thread,ref GuiThread state);
	public static bool Focused(IntPtr w,IntPtr root){
	var info=new GuiThread();info.size=Marshal.SizeOf(info);
	int pid;int tid=GetWindowThreadProcessId(root,out pid);
	return tid!=0&&w!=IntPtr.Zero&&GetGUIThreadInfo(tid,ref info)&&info.focus==w&&info.active==root;
	}
	public static string Range(IntPtr w,IntPtr root){
	IntPtr size,range;
	if(!Edit(w)||GetAncestor(w,2)!=root||ProcessId(w)!=ProcessId(root)||(GetWindowLongW(w,-16)&32)!=0||
	SendFocus(w,14,IntPtr.Zero,IntPtr.Zero,2,300,out size)==IntPtr.Zero||size.ToInt64()<0||size.ToInt64()>65534||
	SendFocus(w,176,IntPtr.Zero,IntPtr.Zero,2,300,out range)==IntPtr.Zero)return "";
	int start=(int)(range.ToInt64()&65535),end=(int)((range.ToInt64()>>16)&65535);
	return start<=end&&end<=size.ToInt64()?size+","+start+","+end:"";
	}
	public static string Paragraph(string text,int index,string mode){
	if(index<1||index>999||text.Length>65534)return "";
	var matches=System.Text.RegularExpressions.Regex.Matches(text,@"(?m)^[^\r\n]+(?:\r?\n[^\r\n]+)*");
	int start=-1,end=0;
	foreach(System.Text.RegularExpressions.Match m in matches){
	if(--index==0){start=m.Index;end=start+m.Length;break;}
	}
	if(start<0)return "";
	if(mode=="text")end=text.Length;
	else if(mode=="heading"){
	var title=System.Text.RegularExpressions.Regex.Match(text.Substring(start),@"(?m)^#{1,6} [^\r\n]+");
	if(!title.Success)return "";
	end=start+title.Index+title.Length;
	}else if(mode!="paragraph")return "";
	return text.Length+","+start+","+end;
	}
	public static bool SelectParagraph(IntPtr w,IntPtr root,int index,string mode){
	var range=Range(w,root);
	if(range==""||!Focused(w,root)||GetForegroundWindow()!=root)return false;
	int n=int.Parse(range.Split(',')[0]);
	var data=new System.Text.StringBuilder(n+1);
	IntPtr count;
	if(SendMessageTimeout(w,13,n+1,data,2,500,out count)==IntPtr.Zero||count.ToInt64()!=n)return false;
	return Restore(w,root,Paragraph(data.ToString(),index,mode));
	}
	public static bool Restore(IntPtr w,IntPtr root,string saved){
	string[] fields=saved.Split(',');
	int size,start,end; IntPtr result;
	return fields.Length==3&&int.TryParse(fields[0],out size)&&int.TryParse(fields[1],out start)&&int.TryParse(fields[2],out end)&&
	start>=0&&start<=end&&end<=size&&size<=65534&&Range(w,root).StartsWith(size+",")&&Focused(w,root)&&GetForegroundWindow()==root&&
	SendFocus(w,177,new IntPtr(start),new IntPtr(end),2,300,out result)!=IntPtr.Zero&&Range(w,root)==saved;
	}
	public static int Write(IntPtr w,IntPtr root,string text,bool passive){
	IntPtr result;
	if(!Edit(w)||GetAncestor(w,2)!=root||ProcessId(w)!=ProcessId(root)||(GetWindowLongW(w,-16)&0x820)!=0||SendMessageTimeout(w,14,0,null,2,400,out result)==IntPtr.Zero||result!=IntPtr.Zero||(!passive&&GetForegroundWindow()!=root))return 0;
	var buf=new System.Text.StringBuilder(502);
	if(SendMessageTimeout(w,12,0,new System.Text.StringBuilder(text),2,500,out result)==IntPtr.Zero||SendMessageTimeout(w,13,502,buf,2,500,out result)==IntPtr.Zero||buf.ToString()!=text)return -1;
	return 1;
	}
	public delegate bool Callback(IntPtr w,IntPtr l);
	[DllImport("user32.dll")]static extern bool EnumWindows(Callback cb,IntPtr l);
	[DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr w);
	[DllImport("user32.dll")]public static extern IntPtr GetWindow(IntPtr w,int cmd);
	[DllImport("user32.dll")]public static extern int GetWindowThreadProcessId(IntPtr w,out int id);
	[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
	[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr w);
	[DllImport("user32.dll")]public static extern bool ShowWindowAsync(IntPtr w,int cmd);
	[DllImport("user32.dll")]public static extern bool IsIconic(IntPtr w);
	[DllImport("user32.dll")]public static extern bool IsHungAppWindow(IntPtr w);
	[DllImport("user32.dll")]public static extern bool SetWindowPos(IntPtr w, IntPtr z,int x,int y,int width,int height,int flags);
	[DllImport("user32.dll")]public static extern int GetWindowLongW(IntPtr w,int n);
	[DllImport("user32.dll")]public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
	[DllImport("user32.dll")]static extern IntPtr WindowFromPoint(Point p);
	[DllImport("user32.dll")]static extern IntPtr GetAncestor(IntPtr w,int flags);
	[DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr w,out RECT rect);
	[DllImport("advapi32.dll")]static extern bool OpenProcessToken(IntPtr proc,int access,out IntPtr token);
	[DllImport("advapi32.dll")]static extern bool GetTokenInformation(IntPtr token,int cls,out int value,int len,out int size);
	[DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr h);
	struct RECT{ public int x,y,r,b; }
	public static bool Elevated(IntPtr proc){
	IntPtr token;if(!OpenProcessToken(proc,8,out token))return true;
	try{int v,n;return !GetTokenInformation(token,20,out v,4,out n)||v!=0;}finally{CloseHandle(token);}
	}
	public static int ProcessId(IntPtr w){int id;GetWindowThreadProcessId(w,out id);return id;}
	public static IntPtr[] Windows(){
	var list=new List<IntPtr>();
	EnumWindows(delegate(IntPtr w,IntPtr l){if(IsWindowVisible(w))list.Add(w);return list.Count<300;},IntPtr.Zero);
	return list.ToArray();
	}
	public static Rectangle Rect(IntPtr w){RECT r;GetWindowRect(w,out r);return Rectangle.FromLTRB(r.x,r.y,r.r,r.b);}
	public static bool Clear(IntPtr w,int x,int y){return GetAncestor(WindowFromPoint(new Point(x,y)),2)==w;}
	public static bool VisibleArea(IntPtr w,int x,int y,int width,int height){
	foreach(int dx in new int[]{1,width/2,width-2})
	foreach(int dy in new int[]{1,height/2,height-2})
	if(!Clear(w,x+dx,y+dy))return false;
	return true;
	}
	public static void Outline(Rectangle r,bool grid){
	using(var f=new Form()){
	f.FormBorderStyle=FormBorderStyle.None;f.StartPosition=FormStartPosition.Manual;
	f.Bounds=r;f.TopMost=true;f.ShowInTaskbar=false;f.BackColor=Color.Magenta;f.TransparencyKey=Color.Magenta;
	f.Paint+=delegate(object sender,PaintEventArgs e){
	using(var pen=new Pen(Color.DodgerBlue,3))
	using(var font=new Font("Segoe UI",16)){
		int n=grid?3:1;
		for(int i=0;i<n*n;i++){
		int x=i%n*r.Width/n,y=i/n*r.Height/n;
		e.Graphics.DrawRectangle(pen,x,y,r.Width/n-2,r.Height/n-2);
		if(grid){e.Graphics.FillRectangle(Brushes.Navy,x,y,30,30);e.Graphics.DrawString((i+1).ToString(),font,Brushes.White,x,y);}
		}
	}
	};
	using(var timer=new Timer()){timer.Interval=grid?5000:2200;timer.Tick+=delegate{f.Close();};timer.Start();f.ShowDialog();}
	}
	}
}
'@
	[void][NativeDesk]::SetThreadDpiAwarenessContext([intptr](-4))
	function blocked($proc){$proc -match '^(chrome|msedge|firefox|brave|opera|vivaldi|arc|zen|browser|credentialuibroker|logonui|keepass.*|1password|bitwarden|talon)$'}
	function textOf($h){try{[Windows.Automation.AutomationElement]::FromHandle($h).Current.Name}catch{''}}
	function appOf($h){Get-Process -Id ([NativeDesk]::ProcessId($h)) -ErrorAction SilentlyContinue}
	function fullScreen{
	$front=[NativeDesk]::GetForegroundWindow()
	if([NativeDesk]::ProcessId($front) -eq $owner){return $false}
	$bounds=[Windows.Forms.Screen]::FromHandle($front).Bounds
	$rect=[NativeDesk]::Rect($front)
	$rect.Equals($bounds) -and (appOf $front).ProcessName -ne 'explorer'
	}
	# window-list-start
	if($op -eq 'windows' -or $op -eq 'return'){
	$rows=foreach($h in [NativeDesk]::Windows()){
	$p=appOf $h
	if(!$p -or $p.Id -eq $owner -or (blocked $p.ProcessName) -or [NativeDesk]::IsHungAppWindow($h)){continue}
	$name=textOf $h
	if(!$name -or $name.Length -gt 300 -or $name -eq 'Program Manager'){continue}
	$parent=[NativeDesk]::GetWindow($h,4)
	$label=''
	if($parent -ne [IntPtr]::Zero -and [NativeDesk]::ProcessId($parent) -eq $p.Id){$label=' · Bağlı olduğu pencere '+(textOf $parent)}
	$version=''
	try{$version=$p.MainModule.FileVersionInfo.FileVersion}catch{}
	$id="$h|$($p.Id)|$name"
	if($op -eq 'return'){
	if(fullScreen){finish 'Tam ekran açık. Odak değiştirilmedi.'}
	if([NativeDesk]::IsIconic($h)){[void][NativeDesk]::ShowWindowAsync($h,9)}
	if([NativeDesk]::SetForegroundWindow($h) -and [NativeDesk]::GetForegroundWindow() -eq $h){finish 'Son pencereye dönüldü.'}
	finish 'Windows pencereyi öne getirmeye izin vermedi.'
	}
	$row=item $id $name "$($p.ProcessName) $version$label"
	$row.app=$p.ProcessName
	$owners=@()
	while($parent -ne [IntPtr]::Zero -and [NativeDesk]::ProcessId($parent) -eq $p.Id -and $owners.Count -lt 8){
	$owners+="$parent|$($p.Id)|$(textOf $parent)"
	$parent=[NativeDesk]::GetWindow($parent,4)
	}
	$row.owners=$owners
	$row
	}
	finish 'Görünür pencereler. Tarayıcılar ve korumalı uygulamalar hariç.' $rows
	}
	# window-list-end
	$parts=$arg -split '\|',3
	$h=[IntPtr]([long]$parts[0])
	$p=appOf $h
	if(!$p -or (blocked $p.ProcessName) -or $p.Id -ne [int]$parts[1] -or $p.Id -eq $owner -or $h -notin [NativeDesk]::Windows()){finish 'Hedef değişti. Listeyi yenile.'}
	if([NativeDesk]::IsHungAppWindow($h)){finish 'Uygulama yanıt vermiyor. Komut atıldı.'}
	try{$elevated=[NativeDesk]::Elevated($p.Handle)}catch{$elevated=$true}
	if($elevated){finish 'Yönetici yetkisi veya korumalı işlem sınırı. Denetimi elle devral.'}
	if((textOf $h) -cne $parts[2]){finish 'Belge değişti. Listeyi yenile.'}
	if(fullScreen){
	$until=[DateTime]::UtcNow.AddSeconds(15)
	while(fullScreen){
	if([DateTime]::UtcNow -ge $until){finish 'Tam ekran hâlâ açık. İşlem iptal edildi.'}
	Start-Sleep -Milliseconds 250
	}
	if([NativeDesk]::ProcessId($h) -ne $p.Id -or [NativeDesk]::IsHungAppWindow($h) -or (textOf $h) -cne $parts[2]){finish 'Beklerken hedef değişti.'}
	}
	$rect=[NativeDesk]::Rect($h)
	# move-start
	if($op -eq 'recover'){
	if([NativeDesk]::IsIconic($h)){[void][NativeDesk]::ShowWindowAsync($h,9)}
	if([NativeDesk]::IsIconic($h)){
	Start-Sleep -Milliseconds 250
	if([NativeDesk]::IsIconic($h)){finish 'Pencere simge durumunda kaldı.'}
	}
	$rect=[NativeDesk]::Rect($h)
	$work=[Windows.Forms.Screen]::PrimaryScreen.WorkingArea
	if([NativeDesk]::SetWindowPos($h,[IntPtr]::Zero,$work.Left,$work.Top,[Math]::Min($work.Width,$rect.Width),[Math]::Min($work.Height,$rect.Height),20)){finish 'Ana ekran çalışma alanına taşındı.'}
	finish 'Pencere taşınamadı.'
	}
	if($op -eq 'activate'){
	if([NativeDesk]::IsIconic($h)){[void][NativeDesk]::ShowWindowAsync($h,9)}
	if([NativeDesk]::SetForegroundWindow($h) -and [NativeDesk]::GetForegroundWindow() -eq $h){finish 'Pencere seçildi.'}
	finish 'Odak elle verilmeli.'
	}
	if($op -eq 'pin'){
	if([NativeDesk]::GetWindowLongW($h,-20) -band 8){finish 'Zaten üstte.'}
	if(![NativeDesk]::SetWindowPos($h,[IntPtr](-1),0,0,0,0,19)){finish 'Pencere sabitlenemedi.'}
	try{Start-Sleep -Seconds 10}finally{if([NativeDesk]::ProcessId($h) -eq $p.Id){[void][NativeDesk]::SetWindowPos($h,[IntPtr](-2),0,0,0,0,19)}}
	finish 'On saniyelik sabitleme sona erdi.'
	}
	# move-end
	if([NativeDesk]::IsIconic($h)){finish 'Önce pencereyi öne getir.'}
	if($inputData.pin -and $op -in 'controls','scroll','ready','grid','locate' -and !([NativeDesk]::GetWindowLongW($h,-20) -band 8)){
	$restore=[NativeDesk]::SetWindowPos($h,[IntPtr](-1),0,0,0,0,19)
	if(!$restore){finish 'Pencere sabitlenemedi.'}
	}
	if($op -eq 'grid'){
	foreach($d in ([string]$inputData.param).ToCharArray()){
	$i=[int]([string]$d)-1
	if($i -lt 0 -or $i -gt 8 -or $rect.Width -lt 90 -or $rect.Height -lt 90){finish 'Izgara sınırına ulaşıldı.'}
	$w=[int]($rect.Width/3);$height=[int]($rect.Height/3)
	$rect=[Drawing.Rectangle]::new(($rect.X+$w*($i%3)),($rect.Y+$height*[Math]::Floor($i/3)),$w,$height)
	}
	[NativeDesk]::Outline($rect,$true)
	finish 'Izgara gösterildi. Alt bölge için 1–9 seç.'
	}

	$root=[Windows.Automation.AutomationElement]::FromHandle($h)
	if($op -eq 'write'){
	$payload=$inputData.param|ConvertFrom-Json
	if($payload.text -isnot [string] -or !$payload.text -or $payload.text.Length -gt 500 -or $payload.text -match '[\p{C}]'){finish 'Tek satırda en fazla 500 karakter gir.'}
	$inputData.param=$payload.id
	}
	if($op -eq 'focus' -and $inputData.param.StartsWith('{')){
	$saved=$inputData.param|ConvertFrom-Json
	if($saved.id -isnot [string] -or $saved.range -isnot [string]){finish 'Konum geçersiz.'}
	$inputData.param=$saved.id
	}
	$walker=[Windows.Automation.TreeWalker]::ControlViewWalker
	function scan{
	$q=New-Object Collections.Queue
	$q.Enqueue(@($root,''))
	$count=0
	$clock=[Diagnostics.Stopwatch]::StartNew()
	while($q.Count){
	if([NativeDesk]::IsHungAppWindow($h) -or [NativeDesk]::ProcessId($h) -ne $p.Id){finish 'Pencere değişti veya yanıt vermiyor. Komut atıldı.'}
	if($clock.ElapsedMilliseconds -gt 6500){break}
	$pair=$q.Dequeue()
	$e=$pair[0];$parent=$pair[1]
	try{
	$c=$e.Current
	if($c.IsPassword -or $c.IsOffscreen){continue}
	$role=$c.ControlType.ProgrammaticName -replace '^ControlType\.',''
	$handle=[intptr]$c.NativeWindowHandle
	if($role -eq 'Pane' -and $c.ClassName -match '^(?:WindowsForms\d+\.)?button(?:\.|$)'){$role='Button'}
	$native=[NativeDesk]::Edit($handle)
	if($native){
		if([NativeDesk]::GetWindowLongW($handle,-16) -band 32){continue}
		$role='Edit'
	}
	$name=$c.Name
	if($role -in 'Pane','Group','Tree','ToolBar','TabItem','MenuItem','Button','Edit','ComboBox','ListItem','CheckBox','RadioButton','DataItem','Document','TreeItem','Tab','SplitButton','Hyperlink','HeaderItem','MenuBar' -and $e -ne $root){
		$r=$c.BoundingRectangle
		$label=''
		if($c.LabeledBy){$label=$c.LabeledBy.Current.Name}
		if($role -in 'Edit','Document','ComboBox'){$name=$label}
		if(!$name){$name=$c.AutomationId}
		if(!$name){$name='Simgeli '+$role}
		if($name.Length -gt 100){$name=$name.Substring(0,100)}
		if($r.Width -ge 4 -and $r.Height -ge 4 -and $r.Width -le 16000 -and $r.Height -le 16000){
		$x=[int]$r.X;$y=[int]$r.Y;$w=[int]$r.Width;$height=[int]$r.Height
		$rid=$e.GetRuntimeId() -join '.'
		$id="$rid/$role/$x/$y/$w/$height/$name/$parent" -replace '[\p{C}]',' '
		$row=item $id $name "$role · $parent"
		if($op -eq 'controls' -and $inputData.param -eq 'print' -and $parts[2] -match 'print|yazdır|baskı' -and $role -in 'Edit','ComboBox' -and $name -match '^(printer|yazıcı|kağıt|kâğıt|paper|copies|kopya|renk|color|colour)\b'){
		$vp=$null
		if($e.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$vp)){
			$val=$vp.Current.Value
			if($val -match '^[\p{L}\d ._()/-]{1,80}$'){$row.details="$name · $val"}
		}
		}
		$row.height=$height;$row.x=$x;$row.y=$y;$row.role=$role;$row.enabled=$c.IsEnabled
		if($op -eq 'bookmark'){
		if($role -ne 'Edit' -or !$c.IsEnabled){continue}
		if($c.HasKeyboardFocus -or ($native -and [NativeDesk]::Focused($handle,$h)) -or ($inputData.param -and $inputData.param -ceq $id)){
			$row.range=[NativeDesk]::Range($handle,$h)
			$row.focused=($c.HasKeyboardFocus -or ($native -and [NativeDesk]::Focused($handle,$h)))
			$row
		}
		continue
		}
		$same=$id -ceq $inputData.param
		if(!$same -and $op -eq 'focus' -and $native -and $saved.range){
		$old=$inputData.param -split '/',7
		if($old.Count -eq 7 -and $old[0] -eq $rid -and $old[1] -eq 'Edit' -and $old[6] -ceq ($id -split '/',7)[6]){$same=$true}
		}
		if($op -in 'locate','invoke','write','focus' -and $same){
		if([NativeDesk]::ProcessId($h) -ne $p.Id -or [NativeDesk]::IsHungAppWindow($h)){finish 'Hedef uygulama değişti veya dondu.'}
		if($inputData.passive -and $op -in 'invoke','write'){
	if(!$c.IsEnabled -or $e.Current.IsPassword -or !$e.Current.BoundingRectangle.Equals($r)){finish 'Arka plan hedefi uygun değil.'}
	if($op -eq 'write' -and $native -and $role -eq 'Edit'){
	#ci
$state=[NativeDesk]::Write($handle,$h,$payload.text,$true)
	if($state -eq 1){finish 'Metin yazıldı ve doğrulandı.'}
	if($state -eq 0){finish 'Yalnız boş ve yazılabilir alan destekleniyor.'}
	finish 'Sonuç belirsiz. Metni elle denetle.'
	}
	$pattern=$null
	if($op -eq 'write' -and $role -eq 'Edit' -and $e.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -and !$pattern.Current.IsReadOnly -and $pattern.Current.Value -ceq ''){
	#ci
$pattern.SetValue($payload.text)
	if($pattern.Current.Value -ceq $payload.text){finish 'Metin yazıldı ve doğrulandı.'}
	finish 'Sonuç belirsiz. Metni elle denetle.'
	}
	if($op -eq 'invoke' -and $role -eq 'Button' -and $e.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){
	#ci
$pattern.Invoke()
	finish 'Tek etkinleştirme isteği gönderildi. Sonucu kontrol et.'
	}
	finish 'Bu alan arka planda çalıştırılamıyor.'
}
#ci
if(!$inputData.passive -and [NativeDesk]::GetForegroundWindow() -ne $h){[void][NativeDesk]::SetForegroundWindow($h)}
		$cx=[int]($x+$w/2);$cy=[int]($y+$height/2)
		$limit=[DateTime]::UtcNow.AddSeconds(2)
		do{
			if([NativeDesk]::IsHungAppWindow($h) -or [NativeDesk]::ProcessId($h) -ne $p.Id){finish 'Hedef yanıt vermiyor. Giriş iptal edildi.'}
			$clear=[NativeDesk]::Clear($h,$cx,$cy)
			if($clear -and $role -in 'Button','MenuItem','SplitButton','CheckBox','RadioButton'){$clear=[NativeDesk]::VisibleArea($h,$x,$y,$w,$height)}
			if($clear){break}
			Start-Sleep -Milliseconds 100
		}while([DateTime]::UtcNow -lt $limit)
		if(!$clear -or !$e.Current.BoundingRectangle.Equals($r) -or (textOf $h) -cne $parts[2]){finish 'Hedefin üstü kapalı veya konumu değişti. İşlem durdu.'}
		if($op -eq 'locate'){
			[NativeDesk]::Outline([Drawing.Rectangle]::new($x,$y,$w,$height),$false)
			finish 'Hedef gösterildi.'
		}
		if(!$e.Current.IsEnabled -or $e.Current.IsOffscreen -or $e.Current.IsPassword -or [NativeDesk]::GetForegroundWindow() -ne $h){finish 'Hedef etkin değil veya odak değişti.'}
		if(($op -eq 'write' -and $role -ne 'Edit') -or ($op -eq 'focus' -and $role -notin 'Edit','Document')){finish 'Metin alanı seç.'}
		if($op -eq 'write'){
			if($native){
			#ci
$state=[NativeDesk]::Write($handle,$h,$payload.text,$false)
			if($state -eq 1){finish 'Metin yazıldı ve doğrulandı.'}
			if($state -eq 0){finish 'Yalnız boş ve yazılabilir alan destekleniyor.'}
			finish 'Sonuç belirsiz. Metni elle denetle.'
			}
			$field=$null
			if(!$e.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$field) -or $field.Current.IsReadOnly -or $field.Current.Value -cne ''){finish 'Yalnız boş ve yazılabilir alan destekleniyor.'}
			if(![NativeDesk]::Clear($h,$cx,$cy) -or [NativeDesk]::GetForegroundWindow() -ne $h){finish 'Odak değişti.'}
			#ci
$field.SetValue($payload.text)
			if([string]::Equals($field.Current.Value,$payload.text,[StringComparison]::Ordinal)){finish 'Metin yazıldı ve doğrulandı.'}
			finish 'Sonuç belirsiz. Metni elle denetle.'
		}
		if($role -in 'Edit','Pane','Document','ComboBox','Tree','Group'){
			if(!$native -or ![NativeDesk]::Focus($handle,$h)){$e.SetFocus()}
			if($op -eq 'focus' -and $saved.range){
			if($saved.range -cmatch '^P:([1-9][0-9]{0,2}):(paragraph|heading|text)$'){
			$i=[int]$Matches[1];$mode=$Matches[2];$tp=$null
			if($native -and [NativeDesk]::SelectParagraph($handle,$h,$i,$mode)){finish 'Metin aralığı seçildi.'}
			if(!$native -and $e.Current.HasKeyboardFocus -and $e.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern,[ref]$tp)){
			$doc=$tp.DocumentRange
			$raw=$doc.GetText(65535)
			$span=[NativeDesk]::Paragraph($raw,$i,$mode).Split(',')
			if($span.Count -eq 3){
				$sub=$raw.Substring($span[1],([int]$span[2]-[int]$span[1]))
				$sel=$doc.FindText($sub,$false,$false)
				if($sel){
				$prefix=$doc.Clone()
				$prefix.MoveEndpointByRange('End',$sel,'Start')
				if($prefix.GetText(65535).Length -eq $span[1] -and $doc.GetText(65535) -ceq $raw -and $e.Current.HasKeyboardFocus -and [NativeDesk]::GetForegroundWindow() -eq $h){
				$sel.Select()
				if($tp.GetSelection()[0].Compare($sel)){finish 'Metin aralığı seçildi.'}
				}
				}
			}
			}
			finish 'Aralık bulunamadı veya alan seçim desteklemiyor.'
			}
			if([NativeDesk]::Restore($handle,$h,$saved.range)){finish 'Metin alanı ve seçim geri yüklendi.'}
			finish 'Seçim geri yüklenemedi. Alanı denetle.'
			}
			if($role -eq 'Edit' -and $e.Current.HasKeyboardFocus){finish 'Metin alanı seçildi.'}
			finish 'Odak isteği gönderildi.'
		}
		$invoke=$null
		if(![NativeDesk]::Clear($h,$cx,$cy)){finish 'Hedefin üstü kapalı.'}
		if($role -eq 'Button'){
			# application-api
			#ci
$sent=[NativeDesk]::Press($handle,$h,$name)
			if($sent -eq -2){finish 'Odak veya hedef değişti.'}
			if($sent -eq -1){finish 'İşlem belirsiz. Tekrarlamadan önce kontrol et.'}
			if($sent -eq 1){finish 'Tek etkinleştirme isteği gönderildi. Win32 düğmesinin sonucunu kontrol et.'}
		}
		if(!$e.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)){
			if($e.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$invoke)){
			#ci
$invoke.Select()
			if(!$invoke.Current.IsSelected){finish 'Sonuç belirsiz. Seçim doğrulanamadı.'}
			finish 'Öğe seçimi istendi.'
			}
			if($e.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$invoke)){
			$oldState=$invoke.Current.ToggleState
			#ci
$invoke.Toggle()
			if($invoke.Current.ToggleState -eq $oldState){finish 'Sonuç belirsiz. Durumu kontrol et.'}
			finish 'Durum değişikliği istendi.'
			}
			if($e.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$invoke)){
			#ci
$invoke.Expand()
			if($invoke.Current.ExpandCollapseState -notin 'Expanded','PartiallyExpanded'){finish 'Sonuç belirsiz. Menü durumunu kontrol et.'}
			finish 'Menünün açılması istendi.'
			}
			[NativeDesk]::Outline([Drawing.Rectangle]::new($x,$y,$w,$height),$false)
			finish 'Otomatik seçim desteklenmiyor. İşaretlenen hedefi elle seç.'
		}
		#ci
$invoke.Invoke()
		finish 'Tek etkinleştirme isteği gönderildi. Sonucu kontrol et.'
		}
		if($op -eq 'icon' -and $role -in 'Button','SplitButton' -and $w -lt 320 -and $height -lt 320 -and [NativeDesk]::VisibleArea($h,$x,$y,$w,$height)){
		$im=New-Object Drawing.Bitmap($w,$height)
		$g=[Drawing.Graphics]::FromImage($im)
		try{
		$g.CopyFromScreen($x,$y,0,0,$im.Size)
		if(![NativeDesk]::VisibleArea($h,$x,$y,$w,$height) -or !$e.Current.BoundingRectangle.Equals($r)){continue}
		$row.hash=(@(foreach($zoom in 1,0.8,0.6){
			$cw=[int]($w*$zoom);$ch=[int]($height*$zoom)
			$clip=$im.Clone([Drawing.Rectangle]::new([int](($w-$cw)/2),[int](($height-$ch)/2),$cw,$ch),$im.PixelFormat)
			try{
			$small=[Drawing.Bitmap]::new($clip,16,16)
			try{
			-join $(foreach($a in 0..15){foreach($b in 0..14){if($small.GetPixel($a,$b).GetBrightness() -gt $small.GetPixel($a,($b+1)).GetBrightness()){'1'}else{'0'}}})
			}finally{$small.Dispose()}
			}finally{$clip.Dispose()}
		}) -join '/')

		}finally{$g.Dispose();$im.Dispose()}
		}
		$row
		}
	}
	if($role -in 'Group','Pane','ToolBar','Tree','List','TabItem' -and $c.Name){
		$parent=($parent+' › '+$c.Name.Substring(0,[Math]::Min(80,$c.Name.Length))).TrimStart(' ›'.ToCharArray())
		if($parent.Length -gt 200){$parent=$parent.Substring($parent.Length-200)}
	}
	$node=$walker.GetFirstChild($e)
	while($node -and $count -lt 1100){$count++;$q.Enqueue(@($node,$parent));$node=$walker.GetNextSibling($node)}
	}catch{if($op -in 'invoke','write'){finish 'İşlem belirsiz. Tekrarlamadan önce kontrol et.'}}
	}
	}
	$rows=@(scan)
	if($op -eq 'bookmark'){
	$focused=@($rows|Where-Object focused)
	if($focused.Count){$rows=$focused}
	if($rows.Count -eq 1){finish 'Alan konumu alındı.' $rows}
	finish 'Tek bir alan bulunamadı.'
	}
	if($op -in 'locate','invoke','focus','write'){finish 'Hedef değişti. Denetimleri yeniden tara.'}
	if($op -eq 'ready'){
	$deadline=[DateTime]::UtcNow.AddSeconds(10)
	do{
	if([NativeDesk]::IsHungAppWindow($h) -or [NativeDesk]::ProcessId($h) -ne $p.Id -or (textOf $h) -cne $parts[2]){finish 'Hedef değişti veya yanıt vermiyor.'}
	$wanted=([string]$inputData.param).ToLower().Replace('ı','i').Split("`n")
	$hit=@($rows|Where-Object {($_.name -split [char]9)[0].ToLower().Replace('ı','i').Replace('&','').TrimEnd('.…'.ToCharArray()) -in $wanted})
	if($hit.Count -gt 1){finish 'Birden fazla denetim eşleşti.'}
	if($hit.Count -eq 1 -and $hit[0].enabled){finish 'Hedef hazır.' $hit}
	Start-Sleep -Milliseconds 280
	$rows=@(scan)
	}while([DateTime]::UtcNow -lt $deadline)
	finish 'Hedef süre içinde etkinleşmedi.'
	}
	if($op -eq 'scroll'){
	if(!$inputData.param){finish 'Arama metni gir.'}
	$scroll=$null
	$collection=$root.FindAll([Windows.Automation.TreeScope]::Subtree,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::IsScrollPatternAvailableProperty,$true))
	for($index=0;$index -lt $collection.Count;$index++){
	$candidate=$collection.Item($index)
	if(!$candidate.Current.IsOffscreen -and $candidate.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern,[ref]$scroll) -and $scroll.Current.VerticallyScrollable){break}
	$scroll=$null
	}
	if(!$scroll){finish 'Kaydırılabilir liste yok.'}
	$seen=@{}
	$sweep=[Diagnostics.Stopwatch]::StartNew()
	for($i=0;$i -le 64;$i++){
	$hits=$rows|Where-Object {
		foreach($term in $inputData.param.Split("`n")){
		if($term -and $_.name.ToLower().Replace('ı','i').Contains($term.ToLower().Replace('ı','i'))){return $true}
		}
	}
	if(@($hits).Count -gt 1){finish 'Birden çok aday var. Hedefi seç.' $hits}
	if($hits){finish 'Eşleşme bulundu.' $hits}
	$key=([string]$scroll.Current.VerticalScrollPercent)+'/'+($rows.name -join '|')
	if($seen[$key] -or $i -eq 64 -or $sweep.ElapsedMilliseconds -gt 15500 -or $scroll.Current.VerticalScrollPercent -ge 100){break}
	$seen[$key]=1
	if([NativeDesk]::IsHungAppWindow($h) -or [NativeDesk]::ProcessId($h) -ne $p.Id -or (textOf $h) -cne $parts[2]){finish 'Pencere yanıt vermiyor veya değişti.'}
	$scroll.Scroll([Windows.Automation.ScrollAmount]::NoAmount,[Windows.Automation.ScrollAmount]::LargeIncrement)
	$settle=[Diagnostics.Stopwatch]::StartNew()
	do{
	Start-Sleep -Milliseconds 150
	$rows=@(scan)
	if(([string]$scroll.Current.VerticalScrollPercent)+'/'+($rows.name -join '|') -cne $key){break}
	}while($settle.ElapsedMilliseconds -lt 1300)
	}
	finish 'Eşleşme bulunmadı. Liste sonu, yinelenen görünüm veya adım sınırı.'
	}
	finish 'Görünür denetimler. Gizli içerik okunmaz.' $rows
}catch{finish 'Windows bu işlemi tamamlayamadı. Hedef, erişim ve aygıt durumunu kontrol et.'}
finally{
	if($restore -and [NativeDesk]::ProcessId($h) -eq $p.Id){[void][NativeDesk]::SetWindowPos($h,[IntPtr](-2),0,0,0,0,19)}
}
