$route=$null
try{
 if($p.ProcessName -eq 'explorer' -and $name -match '^(Refresh|Yenile)( \(F5\))?$'){
    $shell=New-Object -ComObject Shell.Application
    $views=@($shell.Windows()|Where-Object {[intptr]$_.HWND -eq $h})
    if($views.Count -eq 1 -and $views[0].Document.Folder.Self.IsFileSystem){
      $route='Explorer'
    }
 }
 if($p.ProcessName -in 'WINWORD','EXCEL' -and $name -match '^(100%|%100)( \(100%\))?$'){
    $product=if($p.ProcessName -eq 'WINWORD'){'Word'}else{'Excel'}
    $app=[Runtime.InteropServices.Marshal]::GetActiveObject($product+'.Application')
    $view=$app.ActiveWindow
    if([intptr]$view.Hwnd -eq $h){$route=$product}
 }
}catch{$route=$null}
if($route){
 if([NativeDesk]::GetForegroundWindow() -ne $h -or [NativeDesk]::ProcessId($h) -ne $p.Id -or (textOf $h) -cne $parts[2] -or !$e.Current.BoundingRectangle.Equals($r) -or !$e.Current.IsEnabled -or $e.Current.Name -cne $name -or ![NativeDesk]::VisibleArea($h,$x,$y,$w,$height)){finish 'API hedefi değişti. Yeniden seç.'}
 try{
   #ci
   switch($route){
     Explorer {$views[0].Refresh()}
     Word {$view.View.Zoom.Percentage=100;if($view.View.Zoom.Percentage -ne 100){throw 'zoom'}}
     Excel {$view.Zoom=100;if($view.Zoom -ne 100){throw 'zoom'}}
   }
 }catch{finish 'API sonucu belirsiz. Tekrarlamadan kontrol et.'}
 finish "Tek etkinleştirme isteği gönderildi. $route API · Sonucu kontrol et."
}
