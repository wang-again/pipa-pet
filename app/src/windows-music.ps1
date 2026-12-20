$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$task = $asTask.MakeGenericMethod($managerType).Invoke($null, @($managerType::RequestAsync()))
$manager = $task.GetAwaiter().GetResult()

$previous = ''
do {
    $state = 'stopped'
    foreach ($session in $manager.GetSessions()) {
        try { $info = $session.GetPlaybackInfo() } catch { continue }
        if ($info.PlaybackType -ne 'Music') { continue }
        if ($info.PlaybackStatus -eq 'Playing') {
            $state = 'playing'
            break
        }
        if ($info.PlaybackStatus -eq 'Paused') { $state = 'paused' }
    }
    if ($state -ne $previous) { [Console]::WriteLine($state); $previous = $state }
    if (!$env:PIPA_MEDIA_OWNER) { break }
    Start-Sleep -Milliseconds 1000
} while (Get-Process -Id ([int]$env:PIPA_MEDIA_OWNER) -ErrorAction SilentlyContinue)
