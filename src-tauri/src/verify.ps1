# Bu yardımcı, masaüstü taramasının pencere ve alan kimliğini yeniden üretir.
if($op -ne 'proof'){exit 1}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ProofEdit{
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr w,int msg,int len,StringBuilder data,int flags,int ms,out IntPtr res);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr w,int flags);
    public static int Match(IntPtr root, IntPtr w,string expected){
        IntPtr n;
        if(GetAncestor(w,2)!=root || SendMessageTimeout(w,14,0,null,2,400,out n)==IntPtr.Zero)return -1;
        if(n.ToInt64()!=expected.Length)return 0;
        var buf=new StringBuilder(502);
        if(SendMessageTimeout(w,13,502,buf,2,400,out n)==IntPtr.Zero || n.ToInt64()!=expected.Length)return -1;
        return String.Equals(buf.ToString(),expected,StringComparison.Ordinal)?1:0;
    }
}
'@
$parts=$arg -split '\|',3
$h=[IntPtr]([long]$parts[0])
$p=appOf $h
if(!$p -or (blocked $p.ProcessName) -or $p.Id -ne [int]$parts[1] -or $p.Id -eq $owner -or $h -notin [NativeDesk]::Windows()){exit 1}
if([NativeDesk]::IsHungAppWindow($h) -or [NativeDesk]::IsIconic($h) -or [NativeDesk]::Elevated($p.Handle) -or (textOf $h) -cne $parts[2]){exit 1}
$root=[Windows.Automation.AutomationElement]::FromHandle($h)
$walker=[Windows.Automation.TreeWalker]::ControlViewWalker
$q=New-Object Collections.Queue
$q.Enqueue(@($root,''))
$count=0
$clock=[Diagnostics.Stopwatch]::StartNew()
while($q.Count -and $clock.ElapsedMilliseconds -lt 6500){
    $pair=$q.Dequeue()
    $e=$pair[0];$parent=$pair[1]
    try{
        $c=$e.Current
        if($c.IsPassword -or $c.IsOffscreen){continue}
        $role=$c.ControlType.ProgrammaticName -replace '^ControlType\.',''
        $handle=[intptr]$c.NativeWindowHandle
        $native=[NativeDesk]::Edit($handle)
        if($native){
            if([NativeDesk]::GetWindowLongW($handle,-16) -band 32){continue}
            $role='Edit'
        }
        if($role -eq 'Edit' -and $c.ProcessId -eq $p.Id -and $e -ne $root){
            $r=$c.BoundingRectangle
            $name=if($c.LabeledBy){$c.LabeledBy.Current.Name}else{''}
            if(!$name){$name=$c.AutomationId}
            if(!$name){$name='Simgeli Edit'}
            if($name.Length -gt 100){$name=$name.Substring(0,100)}
            $x=[int]$r.X;$y=[int]$r.Y;$w=[int]$r.Width;$height=[int]$r.Height
            $rid=$e.GetRuntimeId() -join '.'
            $id="$rid/Edit/$x/$y/$w/$height/$name/$parent" -replace '[\p{C}]',' '
            if([string]::Equals($id,$inputData.param,[StringComparison]::Ordinal)){
                if($native){
                    if([NativeDesk]::ProcessId($handle) -ne $p.Id -or ([NativeDesk]::GetWindowLongW($handle,-16) -band 32)){exit 1}
                    $status=[ProofEdit]::Match($h,$handle,$inputData.expected)
                    if($status -lt 0){exit 1}
                    $matchesValue=$status -eq 1
                }else{
                $pattern=$null
                if(!$e.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)){exit 1}
                if(!$inputData.expected -and (!$c.IsEnabled -or $pattern.Current.IsReadOnly)){exit 1}
                if($e.Current.IsPassword -or $e.Current.IsOffscreen){exit 1}
                $matchesValue=[string]::Equals($pattern.Current.Value,$inputData.expected,[StringComparison]::Ordinal)
                }
                if([NativeDesk]::ProcessId($h) -ne $p.Id -or (textOf $h) -cne $parts[2] -or !$e.Current.BoundingRectangle.Equals($r) -or $e.Current.IsPassword -or $e.Current.IsOffscreen){exit 1}
                if($matchesValue){[Console]::Write('1')}else{[Console]::Write('0')}
                exit 0
            }
        }
        if($role -in 'Group','Pane','ToolBar','Tree','List','TabItem' -and $c.Name){
            $parent=($parent+' › '+$c.Name.Substring(0,[Math]::Min(80,$c.Name.Length))).TrimStart(' ›'.ToCharArray())
            if($parent.Length -gt 200){$parent=$parent.Substring($parent.Length-200)}
        }
        $node=$walker.GetFirstChild($e)
        while($node -and $count -lt 1100){$count++;$q.Enqueue(@($node,$parent));$node=$walker.GetNextSibling($node)}
    }catch{continue}
}
exit 1
}catch{exit 1}
