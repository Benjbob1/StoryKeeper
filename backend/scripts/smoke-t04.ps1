#requires -Version 5.1
[CmdletBinding()]
param(
    [uri]$BaseUrl = 'https://storykeeper-production-0ed02e73.up.railway.app',
    [string]$AdminEmail = 'admin@storykeeper.example'
)

$ErrorActionPreference = 'Stop'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'

if (-not $BaseUrl.IsAbsoluteUri -or $BaseUrl.AbsolutePath -ne '/' -or
    $BaseUrl.UserInfo -or $BaseUrl.Query -or $BaseUrl.Fragment -or
    ($BaseUrl.Scheme -ne 'https' -and -not ($BaseUrl.Scheme -eq 'http' -and $BaseUrl.IsLoopback))) {
    Write-Host 'FAIL  BaseUrl must be an HTTPS origin or a loopback HTTP origin.'
    exit 1
}
$origin = $BaseUrl.GetLeftPart([UriPartial]::Authority)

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
    Write-Host "FAIL  ${Step}: $detail"
}

Add-Type -AssemblyName System.Net.Http
Add-Type -AssemblyName System.Drawing

function New-SmokeClient([bool]$UseCookies) {
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $UseCookies
    if ($UseCookies) { $handler.CookieContainer = [Net.CookieContainer]::new() }
    $client = [Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(30)
    $client.MaxResponseContentBufferSize = 16MB
    return $client
}

function Invoke-SmokeRequest {
    param(
        [Net.Http.HttpClient]$Client,
        [string]$Method,
        [string]$Path,
        [int[]]$Expected,
        [hashtable]$Json,
        [Net.Http.HttpContent]$Form,
        [string]$Range,
        [switch]$Media
    )

    $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::new($Method), "$origin$Path")
    $response = $null
    try {
        if ($Method -notin 'GET', 'HEAD') { $request.Headers.Add('Origin', $origin) }
        if ($Range) { $request.Headers.Add('Range', $Range) }
        if ($null -ne $Json) {
            $request.Content = [Net.Http.StringContent]::new(
                (ConvertTo-Json -InputObject $Json -Compress), [Text.Encoding]::UTF8, 'application/json'
            )
        }
        if ($null -ne $Form) { $request.Content = $Form }
        $response = $Client.SendAsync($request).GetAwaiter().GetResult()
        $status = [int]$response.StatusCode
        Assert-Smoke ($status -in $Expected) "Expected HTTP $($Expected -join ' or '), received HTTP $status for $Method $Path."
        if ($Media) {
            $cache = $response.Headers.CacheControl
            Assert-Smoke ($cache -and $cache.Private -and $cache.NoStore) 'Expected Cache-Control private, no-store.'
            $declaredLength = $null
            [void]$response.Content.Headers.TryGetValues('Content-Length', [ref]$declaredLength)
            return [pscustomobject]@{
                Bytes = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
                Type = $response.Content.Headers.ContentType.MediaType
                Length = $declaredLength -join ','
                ContentRange = [string]$response.Content.Headers.ContentRange
                AcceptRanges = $response.Headers.AcceptRanges -join ','
            }
        }
        if ($status -eq 204 -or $status -ge 400) { return }

        $payload = ConvertFrom-Json -InputObject ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())
        Assert-Smoke ($payload -and $payload.PSObject.Properties['data']) 'Expected a JSON data envelope.'
        return $payload.data
    } finally {
        if ($null -ne $response) { $response.Dispose() }
        $request.Dispose()
    }
}

function Get-FixtureId($Data) {
    $guid = [guid]::Empty
    Assert-Smoke ([guid]::TryParseExact([string]$Data.id, 'D', [ref]$guid)) 'Expected a resource UUID.'
    return $guid.ToString('D')
}

function New-FixturePortrait([Drawing.Brush]$Background, [Drawing.Brush]$Hair) {
    $bitmap = [Drawing.Bitmap]::new(480, 480)
    $graphics = $null
    $stream = [IO.MemoryStream]::new()
    try {
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $graphics.FillRectangle($Background, 0, 0, 480, 480)
        $graphics.FillEllipse([Drawing.Brushes]::WhiteSmoke, 60, 300, 360, 280)
        $graphics.FillEllipse($Hair, 94, 43, 292, 300)
        $graphics.FillEllipse([Drawing.Brushes]::BurlyWood, 126, 124, 228, 230)
        $graphics.FillEllipse([Drawing.Brushes]::Black, 184, 197, 18, 18)
        $graphics.FillEllipse([Drawing.Brushes]::Black, 278, 197, 18, 18)
        $graphics.DrawArc([Drawing.Pens]::Maroon, 199, 236, 82, 45, 10, 160)
        $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
        return ,$stream.ToArray()
    } finally {
        $stream.Dispose()
        if ($null -ne $graphics) { $graphics.Dispose() }
        $bitmap.Dispose()
    }
}

function Get-FixtureTone {
    # LAME-encoded 440 Hz sine wave, generated at 16 kHz mono with short fades.
    # Embedded so the operator does not need an encoder or a source audio file.
    $encoded = @'
//MoxAAMsIpEAVkwAc886enhtraw7jq2AAg0ljWQGhASebsZwqoXGSmaJIQG6+sYm/8PhBAgQIIQAB4eHh4YId1aSby7KQSA
//MoxAgOcIpsAZ3YAFLxCDMpMCgJMDhYNVD+MJGYOblHMVzEP3zJMtBkRb5nECGGdwySWBxM/v//26nAiM5N///6BrymUFt4
//MoxAkPKHI4Ad4wAWAWAkYEILhg8gKGDwGCYrBwpxzFsH0CeAZSJWxjcCpmJARGYAYdZg1APgIBVVJa0agEcCr///yjLEki
//MoxAcNqG44AO/4gUAAKAQQMAglMDxKMKinMiYIMNoVJDHWwq4wG4CNMZhI2NBTI5VMegQOBqsTqyKxTf//+u5Cu1ujgCgA
//MoxAsOYHosAO/4gCAwbEcw+IIx/Qk0kwQxfl4GMykEDjBjQV82i1zonmM+pQy+EwcKEK2COO/kYp8F///6FoiUqE4HA4eH
//MoxAwO4HosAOf6gCHHszUAjZIXPnDwyasE2NR+AiDCFQMMyVQUw2xQwDQ4YDchApO1o0Fyixf5///+lf///GNMNRWAICMB
//MoxAsNgG44AOf4gQPMEiAwwRTHqaNVesxA9QJMi4ChTAnQHQxALzW86MgGYxwCwgHKWutFb8b///wp4EeZYIZAoIDBg0dm
//MoxBAMYG5AAOf2gShBGc8yYUYg3mK8hFJgVAFQa4rHR45mxiEJiEbaQPLKcMX///uQW2BuKsJECwgWGMwKZqDxwc4mtQj2
//MoxBkMgHI8AOe4gXgeFmYmgPhlZJGNeOYESYiCid7YILmKfNX///+UQxGXdUDAIAY4A8YHgLxhdCsGOEsQZz4QZg8gemAu
//MoxCINCG5cAV4IAQcmA+D2YAYD5gPgDp1yKWUmEioAIRgQCgACjim+6lTDzAGAhmSEAh2kejA3HQNTsLkwRQoTFLHMAAHJ
//MoxCgVsJpgH57YAINQR5hXkAipwzWVEoJYHUyjT/W5y32N5/nWpshAHzNpZ9D/6Hu9Wh//5lH//3+m13cpltAypQJIZUrT
//MoxAwNCJXkAdlgAVmQJCMcYIGIATUlOicWOMBM2FQMqzACgFvnDL+gOLoik12Zqt8FN+LVTEFNRTMuMTAwVVVVVVVVVVVV
'@
    return ,[Convert]::FromBase64String($encoded)
}

function New-FixtureForm([hashtable]$Fields, [hashtable]$Files) {
    $form = [Net.Http.MultipartFormDataContent]::new()
    foreach ($field in $Fields.GetEnumerator()) {
        $form.Add([Net.Http.StringContent]::new($field.Value, [Text.Encoding]::UTF8), $field.Key)
    }
    foreach ($file in $Files.GetEnumerator()) {
        $part = [Net.Http.ByteArrayContent]::new($file.Value.Bytes)
        $part.Headers.ContentType = [Net.Http.Headers.MediaTypeHeaderValue]::new($file.Value.Type)
        $form.Add($part, $file.Key, $file.Value.Name)
    }
    return ,$form
}

function Get-SmokeWebP([Net.Http.HttpClient]$Client, [string]$Path) {
    $media = Invoke-SmokeRequest $Client GET $Path 200 -Media
    $bytes = $media.Bytes
    Assert-Smoke ($media.Type -ceq 'image/webp' -and $bytes.Length -ge 20 -and
        [Text.Encoding]::ASCII.GetString($bytes, 0, 4) -ceq 'RIFF' -and
        [Text.Encoding]::ASCII.GetString($bytes, 8, 4) -ceq 'WEBP') 'Expected a WebP response.'
    return [Convert]::ToBase64String($bytes)
}

function Assert-AudioHeaders($Media, [int]$Length, [string]$ContentRange = '') {
    Assert-Smoke ($Media.Type -ceq 'audio/mpeg') 'Expected audio/mpeg.'
    Assert-Smoke ($Media.Length -ceq [string]$Length) 'Unexpected audio Content-Length.'
    Assert-Smoke ($Media.AcceptRanges -ceq 'bytes') 'Expected Accept-Ranges bytes.'
    Assert-Smoke ($Media.ContentRange -ceq $ContentRange) 'Unexpected audio Content-Range.'
}

function Assert-AudioSlice([Net.Http.HttpClient]$Client, [string]$Path, [byte[]]$Tone) {
    $partial = Invoke-SmokeRequest $Client GET $Path 206 -Range 'bytes=17-80' -Media
    Assert-AudioHeaders $partial 64 "bytes 17-80/$($Tone.Length)"
    $expectedBytes = [Convert]::ToBase64String($Tone, 17, 64)
    Assert-Smoke ([Convert]::ToBase64String($partial.Bytes) -ceq $expectedBytes) 'The partial MP3 bytes differed from the uploaded fixture.'
}

$fixture = "T04 smoke $([guid]::NewGuid().ToString('N'))"
$targets = @{
    member = @{ Path = '/api/family'; Field = 'name' }
    song = @{ Path = '/api/music'; Field = 'title' }
    tablet = @{ Path = '/api/devices'; Field = 'name' }
}
$ids = @{}
$pending = $null
$loginAttempted = $false
$failed = $false
$admin = $null
$tablet = $null
$anonymous = $null

Write-Host "T04 smoke test for $origin"
Write-Host "Fixture marker $fixture"
$step = 'Generate fictional media'
try {
    $portrait = @{ Bytes = (New-FixturePortrait ([Drawing.Brushes]::SteelBlue) ([Drawing.Brushes]::SaddleBrown))
        Type = 'image/png'; Name = 'fictional-portrait.png' }
    $replacement = @{ Bytes = (New-FixturePortrait ([Drawing.Brushes]::DarkSeaGreen) ([Drawing.Brushes]::Black))
        Type = 'image/png'; Name = 'fictional-replacement.png' }
    $tone = Get-FixtureTone
    $audio = @{ Bytes = $tone; Type = 'audio/mpeg'; Name = 'fictional-440hz.mp3' }
    Write-Host "PASS  $step"

    $step = 'Admin login'
    $admin = New-SmokeClient $true
    $tablet = New-SmokeClient $true
    $anonymous = New-SmokeClient $false
    $password = Read-Host "Demo admin password for $AdminEmail" -AsSecureString
    $passwordPointer = [IntPtr]::Zero
    try {
        $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
        $loginAttempted = $true
        $identity = Invoke-SmokeRequest $admin POST '/api/auth/login' 200 -Json @{
            email = $AdminEmail
            password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
        }
    } finally {
        if ($passwordPointer -ne [IntPtr]::Zero) {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
        }
        if ($null -ne $password) { $password.Dispose() }
    }
    Assert-Smoke ($identity.role -ceq 'ADMIN') 'Expected an admin session.'
    Write-Host "PASS  $step"

    $step = 'Pair and verify a separate tablet session'
    $link = Invoke-SmokeRequest $admin POST '/api/auth/link-codes' 201
    Assert-Smoke ($link.code -cmatch '^\d{8}$') 'Expected an eight-digit pairing code.'
    $pending = 'tablet'
    try {
        $paired = Invoke-SmokeRequest $tablet POST '/api/auth/pair' 201 -Json @{ code = $link.code; name = $fixture }
        Assert-Smoke ($paired.displayName -ceq $fixture) 'Tablet name did not match the fixture.'
        $ids.tablet = Get-FixtureId $paired
        $pending = $null
    } finally {
        $link = $null
    }
    $tabletIdentity = Invoke-SmokeRequest $tablet GET '/api/auth/me' 200
    $adminIdentity = Invoke-SmokeRequest $admin GET '/api/auth/me' 200
    Assert-Smoke ($tabletIdentity.role -ceq 'DEVICE' -and $tabletIdentity.id -eq $ids.tablet -and
        $tabletIdentity.familyId -eq $identity.familyId -and $adminIdentity.role -ceq 'ADMIN' -and
        $adminIdentity.id -eq $identity.id) 'Admin and tablet sessions did not match the expected actor and family.'
    Write-Host "PASS  $step"

    $step = 'Create, retrieve, and edit a temporary family member'
    $pending = 'member'
    $member = Invoke-SmokeRequest $admin POST '/api/family' 201 -Form (
        New-FixtureForm @{ name = $fixture; relationship = 'Cousin'; description = 'Fictional smoke portrait' } @{ image = $portrait }
    )
    Assert-Smoke ($member.name -ceq $fixture) 'Member name did not match the fixture.'
    $ids.member = Get-FixtureId $member
    $pending = $null
    $memberPath = "/api/family/$($ids.member)"
    $portraitPath = "$memberPath/image"
    $portraitThumb = "$memberPath/thumbnail"
    $saved = Invoke-SmokeRequest $admin GET $memberPath 200
    Assert-Smoke ($saved.id -eq $ids.member -and $saved.name -ceq $fixture -and $saved.relationship -ceq 'Cousin' -and
        $saved.description -ceq 'Fictional smoke portrait' -and $saved.imageUrl -ceq $portraitPath -and
        $saved.thumbnailUrl -ceq $portraitThumb) 'Stored member metadata or media URLs differed.'
    $edited = Invoke-SmokeRequest $admin PATCH $memberPath 200 -Json @{ relationship = 'Sibling'; description = $null }
    Assert-Smoke ($edited.id -eq $ids.member -and $edited.name -ceq $fixture -and $edited.relationship -ceq 'Sibling' -and
        $edited.PSObject.Properties['description'] -and $null -eq $edited.description) 'Member edit did not preserve or clear the expected fields.'
    Write-Host "PASS  $step"

    $step = 'Replace the portrait and verify both WebPs changed'
    $oldImage = Get-SmokeWebP $admin $portraitPath
    $oldThumbnail = Get-SmokeWebP $admin $portraitThumb
    $updated = Invoke-SmokeRequest $admin PUT $portraitPath 200 -Form (New-FixtureForm @{} @{ image = $replacement })
    Assert-Smoke ($updated.id -eq $ids.member -and $updated.imageUrl -ceq $portraitPath -and
        $updated.thumbnailUrl -ceq $portraitThumb) 'Portrait replacement changed the resource or media URLs.'
    Assert-Smoke ((Get-SmokeWebP $admin $portraitPath) -cne $oldImage) 'Portrait bytes did not change.'
    Assert-Smoke ((Get-SmokeWebP $admin $portraitThumb) -cne $oldThumbnail) 'Portrait thumbnail bytes did not change.'
    Write-Host "PASS  $step"

    $step = 'Upload, retrieve, and edit a temporary song with a cover'
    $pending = 'song'
    $song = Invoke-SmokeRequest $admin POST '/api/music' 201 -Form (
        New-FixtureForm @{ title = $fixture; artist = 'Fictional Test Tone' } @{ audio = $audio; cover = $portrait }
    )
    Assert-Smoke ($song.title -ceq $fixture) 'Song title did not match the fixture.'
    $ids.song = Get-FixtureId $song
    $pending = $null
    $songPath = "/api/music/$($ids.song)"
    $audioPath = "$songPath/audio"
    $coverPath = "$songPath/cover"
    $coverThumb = "$songPath/thumbnail"
    $saved = Invoke-SmokeRequest $admin GET $songPath 200
    Assert-Smoke ($saved.id -eq $ids.song -and $saved.title -ceq $fixture -and $saved.artist -ceq 'Fictional Test Tone' -and
        $saved.audioUrl -ceq $audioPath -and $saved.coverUrl -ceq $coverPath -and
        $saved.thumbnailUrl -ceq $coverThumb) 'Stored song metadata or media URLs differed.'
    $edited = Invoke-SmokeRequest $admin PATCH $songPath 200 -Json @{ artist = $null }
    Assert-Smoke ($edited.id -eq $ids.song -and $edited.title -ceq $fixture -and
        $edited.PSObject.Properties['artist'] -and $null -eq $edited.artist) 'Song edit did not preserve or clear the expected fields.'
    Write-Host "PASS  $step"

    $step = 'Replace, remove, and set the optional album cover'
    $oldCover = Get-SmokeWebP $admin $coverPath
    $oldCoverThumbnail = Get-SmokeWebP $admin $coverThumb
    $updated = Invoke-SmokeRequest $admin PUT $coverPath 200 -Form (New-FixtureForm @{} @{ cover = $replacement })
    Assert-Smoke ($updated.id -eq $ids.song -and $updated.coverUrl -ceq $coverPath -and
        $updated.thumbnailUrl -ceq $coverThumb) 'Cover replacement changed the resource or media URLs.'
    Assert-Smoke ((Get-SmokeWebP $admin $coverPath) -cne $oldCover) 'Cover bytes did not change.'
    Assert-Smoke ((Get-SmokeWebP $admin $coverThumb) -cne $oldCoverThumbnail) 'Cover thumbnail bytes did not change.'
    Invoke-SmokeRequest $admin DELETE $coverPath 204
    $withoutCover = Invoke-SmokeRequest $admin GET $songPath 200
    Assert-Smoke ($withoutCover.PSObject.Properties['coverUrl'] -and $null -eq $withoutCover.coverUrl -and
        $withoutCover.PSObject.Properties['thumbnailUrl'] -and $null -eq $withoutCover.thumbnailUrl) 'Removed cover URLs should be null.'
    Invoke-SmokeRequest $admin GET $coverPath 404
    Invoke-SmokeRequest $admin GET $coverThumb 404
    $restored = Invoke-SmokeRequest $admin PUT $coverPath 200 -Form (New-FixtureForm @{} @{ cover = $portrait })
    Assert-Smoke ($restored.coverUrl -ceq $coverPath -and $restored.thumbnailUrl -ceq $coverThumb) 'Expected both cover URLs after setting the cover.'
    $null = Get-SmokeWebP $admin $coverPath
    $null = Get-SmokeWebP $admin $coverThumb
    Write-Host "PASS  $step"

    $step = 'Verify full MP3, partial MP3, authenticated HEAD, and unsatisfiable range'
    $full = Invoke-SmokeRequest $admin GET $audioPath 200 -Media
    Assert-AudioHeaders $full $tone.Length
    $matchesTone = [Convert]::ToBase64String($full.Bytes) -ceq [Convert]::ToBase64String($tone)
    Assert-Smoke $matchesTone 'The full MP3 bytes differed from the uploaded fixture.'
    Assert-AudioSlice $admin $audioPath $tone
    $head = Invoke-SmokeRequest $admin HEAD $audioPath 200 -Media
    Assert-AudioHeaders $head $tone.Length
    Assert-Smoke ($head.Bytes.Length -eq 0) 'HEAD returned a response body.'
    $invalidRange = Invoke-SmokeRequest $admin GET $audioPath 416 -Range "bytes=$($tone.Length)-" -Media
    Assert-Smoke ($invalidRange.AcceptRanges -ceq 'bytes' -and $invalidRange.ContentRange -ceq "bytes */$($tone.Length)" -and
        $invalidRange.Length -ceq '0' -and $invalidRange.Bytes.Length -eq 0) 'Unexpected unsatisfiable range headers or body.'
    Write-Host "PASS  $step"

    $step = 'Verify tablet reads and reject tablet writes and unauthenticated media'
    $tabletMember = Invoke-SmokeRequest $tablet GET $memberPath 200
    $tabletSong = Invoke-SmokeRequest $tablet GET $songPath 200
    Assert-Smoke ($tabletMember.id -eq $ids.member -and $tabletMember.relationship -ceq 'Sibling' -and
        $tabletMember.PSObject.Properties['description'] -and $null -eq $tabletMember.description -and
        $tabletSong.id -eq $ids.song -and $tabletSong.PSObject.Properties['artist'] -and
        $null -eq $tabletSong.artist) 'The tablet did not see the saved metadata.'
    foreach ($path in $portraitPath, $portraitThumb, $coverPath, $coverThumb) {
        $null = Get-SmokeWebP $tablet $path
        Invoke-SmokeRequest $anonymous GET $path 401
    }
    Assert-AudioSlice $tablet $audioPath $tone
    Invoke-SmokeRequest $anonymous GET $audioPath 401 -Range 'bytes=17-80'
    Invoke-SmokeRequest $anonymous HEAD $audioPath 401
    Invoke-SmokeRequest $tablet PATCH $memberPath 403 -Json @{ relationship = 'Forbidden tablet edit' }
    Invoke-SmokeRequest $tablet PATCH $songPath 403 -Json @{ artist = 'Forbidden tablet edit' }
    Invoke-SmokeRequest $tablet DELETE $coverPath 403
    Write-Host "PASS  $step"

    $step = 'Revoke the tablet and deny new portrait and audio requests'
    Invoke-SmokeRequest $admin DELETE "/api/devices/$($ids.tablet)" 204
    $ids.Remove('tablet')
    Invoke-SmokeRequest $tablet GET $portraitPath 401
    Invoke-SmokeRequest $tablet GET $portraitThumb 401
    Invoke-SmokeRequest $tablet GET $audioPath 401 -Range 'bytes=17-80'
    Write-Host "PASS  $step"

    $step = 'Delete fixtures and verify their media is inaccessible'
    Invoke-SmokeRequest $admin DELETE $memberPath 204
    $ids.Remove('member')
    Invoke-SmokeRequest $admin DELETE $songPath 204
    $ids.Remove('song')
    foreach ($path in $memberPath, $songPath, $portraitPath, $portraitThumb, $audioPath, $coverPath, $coverThumb) {
        Invoke-SmokeRequest $admin GET $path 404
    }
    Write-Host "PASS  $step"
} catch {
    $failed = $true
    Write-Failure $step $_.Exception
} finally {
    if ($pending) {
        # A request can commit before the client receives its ID. Recover only the exact, unique run marker.
        try {
            $target = $targets[$pending]
            $found = @(Invoke-SmokeRequest $admin GET $target.Path 200 | Where-Object {
                $_.($target.Field) -ceq $fixture
            })
            Assert-Smoke ($found.Count -le 1) 'Multiple matches for the fixture marker. Review manually.'
            if ($found.Count -eq 1) { $ids[$pending] = Get-FixtureId $found[0] }
        } catch {
            $failed = $true
            Write-Failure "Recover $pending fixture for cleanup" $_.Exception
        }
    }
    foreach ($kind in 'tablet', 'song', 'member') {
        if ($ids.ContainsKey($kind)) {
            try {
                $path = "$($targets[$kind].Path)/$($ids[$kind])"
                Invoke-SmokeRequest $admin DELETE $path @(204, 404)
                Write-Host "PASS  Cleanup of $kind fixture"
            } catch {
                $failed = $true
                Write-Failure "Cleanup of $kind fixture" $_.Exception
            }
        }
    }
    if ($loginAttempted) {
        try {
            Invoke-SmokeRequest $admin POST '/api/auth/logout' @(204, 401)
            Write-Host 'PASS  Admin session cleanup'
        } catch {
            $failed = $true
            Write-Failure 'Admin logout' $_.Exception
        }
    }
    foreach ($client in @($admin, $tablet, $anonymous)) {
        if ($null -ne $client) { $client.Dispose() }
    }
}

if ($failed) {
    Write-Host 'FAIL  T04 smoke test. Use the fixture marker above if cleanup needs review.'
    exit 1
}
Write-Host 'PASS  T04 smoke test'
exit 0
