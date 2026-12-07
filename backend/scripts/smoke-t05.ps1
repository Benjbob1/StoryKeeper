#requires -Version 5.1
[CmdletBinding()]
param(
    [uri]$BaseUrl = 'http://localhost:3000',
    [string]$AdminEmail = 'admin@storykeeper.example',
    [switch]$AllowRailway
)

$ErrorActionPreference = 'Stop'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'

if (-not $BaseUrl.IsAbsoluteUri -or $BaseUrl.Scheme -notin 'http', 'https' -or $BaseUrl.AbsolutePath -ne '/' -or
    $BaseUrl.UserInfo -or $BaseUrl.Query -or $BaseUrl.Fragment) {
    Write-Host 'FAIL  BaseUrl must be an HTTP or HTTPS origin without user info, a path, a query, or a fragment.'
    exit 1
}
$origin = $BaseUrl.GetLeftPart([UriPartial]::Authority)
$railwayOrigin = 'https://storykeeper-production-0ed02e73.up.railway.app'
if (-not $BaseUrl.IsLoopback -and -not ($AllowRailway -and $origin -ceq $railwayOrigin)) {
    Write-Host "FAIL  BaseUrl must be a loopback origin or $railwayOrigin with -AllowRailway."
    exit 1
}
Add-Type -AssemblyName System.Net.Http

function Assert-Smoke($Condition, [string]$Detail) {
    if (-not $Condition) {
        $failure = [InvalidOperationException]::new()
        $failure.Data['SmokeDetail'] = $Detail
        throw $failure
    }
}

function Write-Failure([string]$Step, [Exception]$Failure) {
    $detail = $Failure.Data['SmokeDetail']
    if (-not $detail) { $detail = "Request or local operation failed ($($Failure.GetType().Name))." }
    Write-Host "FAIL  $Step - $detail"
}

function New-SmokeClient([bool]$UseCookies) {
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseProxy = $false
    $handler.UseCookies = $UseCookies
    $client = [Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(30)
    return $client
}

function Invoke-SmokeRequest {
    param(
        [Net.Http.HttpClient]$Client,
        [string]$Method,
        [string]$Path,
        [int[]]$Expected,
        [hashtable]$Json,
        [Net.Http.HttpContent]$Form
    )
    $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::new($Method), "$origin$Path")
    $response = $null
    try {
        if ($Method -ne 'GET') { $request.Headers.Add('Origin', $origin) }
        if ($null -ne $Json) {
            $request.Content = [Net.Http.StringContent]::new(
                (ConvertTo-Json -InputObject $Json -Compress), [Text.Encoding]::UTF8, 'application/json'
            )
        }
        if ($null -ne $Form) { $request.Content = $Form }
        $response = $Client.SendAsync($request).GetAwaiter().GetResult()
        $status = [int]$response.StatusCode
        Assert-Smoke ($status -in $Expected) "Expected HTTP $($Expected -join ' or '), received HTTP $status for $Method $Path."
        if ($status -eq 204 -or $status -ge 400) { return }
        $payload = ConvertFrom-Json -InputObject ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())
        Assert-Smoke ($payload -and $payload.PSObject.Properties['data']) 'Expected a JSON data envelope.'
        return $payload.data
    } finally {
        if ($response) { $response.Dispose() }
        $request.Dispose()
    }
}

function Assert-Settings($Actual, [hashtable]$Expected) {
    Assert-Smoke ($Actual.displayDuration -eq $Expected.displayDuration -and
        $Actual.autoplay -eq $Expected.autoplay -and
        $Actual.backgroundSongId -eq $Expected.backgroundSongId) 'Unexpected slideshow settings.'
}

function New-FixturePhoto([string]$Title, [string]$MemoryDate) {
    $png = 'iVBORw0KGgoAAAANSUhEUgAAAgAAAAEACAMAAADyTj5VAAAAA1BMVEVJeG6V3TQ0AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAl0lEQVR4nO3QAQ0AAADCoPdP7ewBESgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPjABHgABP0Fz6wAAAABJRU5ErkJggg=='
    $form = [Net.Http.MultipartFormDataContent]::new()
    $form.Add([Net.Http.StringContent]::new($Title), 'title')
    if ($MemoryDate) { $form.Add([Net.Http.StringContent]::new($MemoryDate), 'memoryDate') }
    $image = [Net.Http.ByteArrayContent]::new([Convert]::FromBase64String($png))
    $image.Headers.ContentType = [Net.Http.Headers.MediaTypeHeaderValue]::new('image/png')
    $form.Add($image, 'image', 'fictional-photo.png')
    return ,$form
}

function New-FixtureSong([string]$Title) {
    # Forty-five MPEG Layer III frames encoding roughly one second of silence.
    $bytes = [byte[]]::new(45 * 417)
    $header = [byte[]](255, 251, 144, 192)
    for ($index = 0; $index -lt 45; $index++) {
        $header.CopyTo($bytes, $index * 417)
    }
    $form = [Net.Http.MultipartFormDataContent]::new()
    $form.Add([Net.Http.StringContent]::new($Title), 'title')
    $audio = [Net.Http.ByteArrayContent]::new($bytes)
    $audio.Headers.ContentType = [Net.Http.Headers.MediaTypeHeaderValue]::new('audio/mpeg')
    $form.Add($audio, 'audio', 'fictional-silence.mp3')
    return ,$form
}

$slideshow = '/api/slideshow'
$settings = "$slideshow/settings"
$fixture = "T05 smoke $([guid]::NewGuid().ToString('N'))"
$photoFixtures = @(
    @{ Title = "$fixture undated"; Date = $null },
    @{ Title = "$fixture later"; Date = '2020-06-15' },
    @{ Title = "$fixture earlier"; Date = '2010-03-12' }
)
$attemptedPhotoTitles = @()
$original = $null
$failed = $false
$loginAttempted = $false
$songAttempted = $false
$pairAttempted = $false
$admin = New-SmokeClient $true
$tablet = New-SmokeClient $true
$anonymous = New-SmokeClient $false

Write-Host "T05 smoke test for $origin"
Write-Host "Fixture marker $fixture"
$step = 'Login and snapshot settings'
try {
    $password = Read-Host 'Fictional demo admin password' -AsSecureString
    $credential = [pscredential]::new($AdminEmail, $password)
    $loginAttempted = $true
    try {
        $null = Invoke-SmokeRequest $admin POST '/api/auth/login' 200 -Json @{
            email = $AdminEmail; password = $credential.GetNetworkCredential().Password
        }
    } finally {
        $password.Dispose()
    }
    $initial = Invoke-SmokeRequest $admin GET $settings 200
    $original = @{
        displayDuration = $initial.displayDuration
        autoplay = $initial.autoplay
        backgroundSongId = $initial.backgroundSongId
    }
    Write-Host "PASS  $step"

    $step = 'Private access and chronological photo order'
    $null = Invoke-SmokeRequest $anonymous GET $slideshow 401
    $null = Invoke-SmokeRequest $anonymous GET $settings 401
    $null = Invoke-SmokeRequest $anonymous PATCH $settings 401 -Json @{ autoplay = $false }
    $createdPhotos = @(foreach ($photo in $photoFixtures) {
        $attemptedPhotoTitles += $photo.Title
        $created = Invoke-SmokeRequest $admin POST '/api/photos' 201 -Form (New-FixturePhoto $photo.Title $photo.Date)
        Assert-Smoke ($created.title -ceq $photo.Title -and $created.memoryDate -ceq $photo.Date) 'Unexpected fixture photo metadata.'
        ([guid]$created.id).ToString('D')
    })
    $show = Invoke-SmokeRequest $admin GET $slideshow 200
    Assert-Settings $show.settings $original
    $fixturePhotoIds = @($show.photos | Where-Object { $_.id -cin $createdPhotos } | ForEach-Object { $_.id })
    Assert-Smoke (($fixturePhotoIds -join ',') -ceq ($createdPhotos[2, 1, 0] -join ',')) 'Expected earlier, later, then undated fixture in the slideshow.'
    $photos = @(Invoke-SmokeRequest $admin GET '/api/photos' 200)
    $showIds = @($show.photos | ForEach-Object { $_.id }) -join ','
    $photoIds = @($photos | ForEach-Object { $_.id }) -join ','
    Assert-Smoke ($showIds -ceq $photoIds) 'Slideshow photo order differs from the photo list.'
    Write-Host "PASS  $step"

    $step = 'Duration and partial updates'
    $null = Invoke-SmokeRequest $admin PATCH $settings 400 -Json @{ displayDuration = 0 }
    $null = Invoke-SmokeRequest $admin PATCH $settings 400 -Json @{ displayDuration = 61 }
    Assert-Settings (Invoke-SmokeRequest $admin PATCH $settings 200 -Json @{ displayDuration = 1 }) @{
        displayDuration = 1; autoplay = $original.autoplay; backgroundSongId = $original.backgroundSongId
    }
    $updated = @{ displayDuration = 60; autoplay = -not $original.autoplay; backgroundSongId = $original.backgroundSongId }
    $null = Invoke-SmokeRequest $admin PATCH $settings 200 -Json @{
        displayDuration = $updated.displayDuration; autoplay = $updated.autoplay
    }
    Assert-Settings (Invoke-SmokeRequest $admin GET $settings 200) $updated
    Write-Host "PASS  $step"

    $step = 'Assign, clear and delete background song'
    $songAttempted = $true
    $song = Invoke-SmokeRequest $admin POST '/api/music' 201 -Form (New-FixtureSong $fixture)
    $songId = ([guid]$song.id).ToString('D')
    $updated.backgroundSongId = $songId
    Assert-Settings (Invoke-SmokeRequest $admin PATCH $settings 200 -Json @{ backgroundSongId = $songId }) $updated
    $updated.backgroundSongId = $null
    Assert-Settings (Invoke-SmokeRequest $admin PATCH $settings 200 -Json @{ backgroundSongId = $null }) $updated
    $null = Invoke-SmokeRequest $admin PATCH $settings 200 -Json @{ backgroundSongId = $songId }
    $null = Invoke-SmokeRequest $admin DELETE "/api/music/$songId" 204
    Assert-Settings (Invoke-SmokeRequest $admin GET $settings 200) $updated
    Write-Host "PASS  $step"

    $step = 'Tablet read and write permissions'
    $code = Invoke-SmokeRequest $admin POST '/api/auth/link-codes' 201
    $pairAttempted = $true
    $null = Invoke-SmokeRequest $tablet POST '/api/auth/pair' 201 -Json @{ code = $code.code; name = $fixture }
    $show = Invoke-SmokeRequest $tablet GET $slideshow 200
    Assert-Settings $show.settings $updated
    Assert-Settings (Invoke-SmokeRequest $tablet GET $settings 200) $updated
    $null = Invoke-SmokeRequest $tablet PATCH $settings 403 -Json @{ autoplay = $original.autoplay }
    Write-Host "PASS  $step"
} catch {
    Write-Failure $step $_.Exception
    $failed = $true
} finally {
    if ($original) {
        try {
            Assert-Settings (Invoke-SmokeRequest $admin PATCH $settings 200 -Json $original) $original
            Write-Host 'PASS  Restore original slideshow settings'
        } catch {
            Write-Failure 'Restore original slideshow settings' $_.Exception
            $failed = $true
        }
    }
    foreach ($target in @(
        @{ Markers = $attemptedPhotoTitles; Path = '/api/photos'; Field = 'title' },
        @{ Markers = @(if ($songAttempted) { $fixture }); Path = '/api/music'; Field = 'title' },
        @{ Markers = @(if ($pairAttempted) { $fixture }); Path = '/api/devices'; Field = 'name' }
    )) {
        if (-not $target.Markers) { continue }
        try {
            $items = Invoke-SmokeRequest $admin GET $target.Path 200
            foreach ($item in $items) {
                if ($item.($target.Field) -cin $target.Markers) {
                    $id = ([guid]$item.id).ToString('D')
                    $null = Invoke-SmokeRequest $admin DELETE "$($target.Path)/$id" @(204, 404)
                }
            }
        } catch {
            Write-Failure "Clean up $($target.Path) fixture" $_.Exception
            $failed = $true
        }
    }
    if ($loginAttempted) {
        try {
            $null = Invoke-SmokeRequest $admin POST '/api/auth/logout' @(204, 401)
        } catch {
            Write-Failure 'Log out' $_.Exception
            $failed = $true
        }
    }
    foreach ($client in @($anonymous, $tablet, $admin)) { $client.Dispose() }
}

if ($failed) {
    Write-Host 'FAIL  T05 smoke test. Use the fixture marker above if cleanup needs review.'
    exit 1
}
Write-Host 'PASS  T05 smoke test'
exit 0
