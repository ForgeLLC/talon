$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$inputData=[Console]::In.ReadToEnd()|ConvertFrom-Json
if($inputData.action -eq 'temperature'){
 $sensors=Get-CimInstance -Namespace root/WMI -ClassName MSAcpi_ThermalZoneTemperature -OperationTimeoutSec 4
 $max=($sensors|Measure-Object -Property CurrentTemperature -Maximum).Maximum
 if($max -gt 2331 -and $max -lt 4532){[Console]::Write([Math]::Round($max/10-273.15,1).ToString([Globalization.CultureInfo]::InvariantCulture));exit 0}
 exit 1
}
$base='http://127.0.0.1:11434/api/'
$list=Invoke-RestMethod -Uri ($base+'tags') -MaximumRedirection 0 -TimeoutSec 4
if($inputData.action -eq 'list'){[Console]::Write((ConvertTo-Json -Compress -InputObject @($list.models|Select-Object -First 60 -ExpandProperty name)));exit 0}
if($list.models.name -cnotcontains $inputData.model){exit 1}
$duration=if($inputData.action -eq 'load'){'10m'}else{0}
$payload=@{model=$inputData.model;keep_alive=$duration;stream=$false}|ConvertTo-Json -Compress
$reply=Invoke-RestMethod -Uri ($base+'generate') -Method Post -ContentType 'application/json' -Body $payload -TimeoutSec 55 -MaximumRedirection 0
if(!$reply.done){exit 1}
[Console]::Write("true")

