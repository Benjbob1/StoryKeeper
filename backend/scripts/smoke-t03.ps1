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
    Write-Host "FAIL  ${Step}: $detail"
}

function New-SmokeClient([bool]$UseCookies) {
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $UseCookies
    if ($UseCookies) { $handler.CookieContainer = [Net.CookieContainer]::new() }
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
        [Net.Http.HttpContent]$Form,
        [switch]$WebP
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

        if ($WebP) {
            Assert-Smoke ($response.Content.Headers.ContentType.MediaType -eq 'image/webp') 'Expected image/webp.'
            $cache = $response.Headers.CacheControl
            Assert-Smoke ($cache -and $cache.Private -and $cache.NoStore) 'Expected Cache-Control private, no-store.'
            $bytes = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
            $isWebP = $bytes.Length -ge 20 -and [Text.Encoding]::ASCII.GetString($bytes, 0, 4) -ceq 'RIFF' -and
                [Text.Encoding]::ASCII.GetString($bytes, 8, 4) -ceq 'WEBP'
            Assert-Smoke $isWebP 'Expected a WebP response body.'
            return
        }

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

function New-PhotoForm([string]$Title, [string]$Description, [string]$Date, [string]$CategoryId) {
    # Generated 512x256 solid-color PNG. The fixture has no personal content.
    $png = 'iVBORw0KGgoAAAANSUhEUgAAAgAAAAEACAMAAADyTj5VAAAAA1BMVEVJeG6V3TQ0AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAl0lEQVR4nO3QAQ0AAADCoPdP7ewBESgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPjABHgABP0Fz6wAAAABJRU5ErkJggg=='
    $form = [Net.Http.MultipartFormDataContent]::new()
    $image = [Net.Http.ByteArrayContent]::new([Convert]::FromBase64String($png))
    $image.Headers.ContentType = [Net.Http.Headers.MediaTypeHeaderValue]::new('image/png')
    $form.Add($image, 'image', 'fictional-smoke.png')

    $fields = @{ title = $Title; description = $Description; memoryDate = $Date; categoryId = $CategoryId }
    foreach ($field in $fields.GetEnumerator()) {
        $form.Add([Net.Http.StringContent]::new($field.Value, [Text.Encoding]::UTF8), $field.Key)
    }
    return ,$form
}

$fixture = "T03 smoke $([guid]::NewGuid().ToString('N'))"
$description = 'Generated fictional image for the T03 smoke check.'
$memoryDate = '2024-02-29'
$targets = @{
    category = @{ Path = '/api/categories'; Field = 'name' }
    photo = @{ Path = '/api/photos'; Field = 'title' }
    tablet = @{ Path = '/api/devices'; Field = 'name' }
}
$ids = @{}
$pending = $null
$loginAttempted = $false
$failed = $false
$admin = $null
$tablet = $null
$anonymous = $null

Write-Host "T03 smoke test for $origin"
Write-Host "Fixture marker $fixture"
$step = 'Admin login'
try {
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

    $step = 'Create temporary category'
    $pending = 'category'
    $category = Invoke-SmokeRequest $admin POST '/api/categories' 201 -Json @{ name = $fixture }
    $ids.category = Get-FixtureId $category
    $pending = $null
    $categoryPath = "/api/categories/$($ids.category)"
    Assert-Smoke ($category.name -ceq $fixture) 'Category name did not match the fixture.'
    Write-Host "PASS  $step"

    $step = 'Upload photo and verify metadata'
    $pending = 'photo'
    $uploaded = Invoke-SmokeRequest $admin POST '/api/photos' 201 -Form (
        New-PhotoForm $fixture $description $memoryDate $ids.category
    )
    $ids.photo = Get-FixtureId $uploaded
    $pending = $null
    $photoPath = "/api/photos/$($ids.photo)"
    $imagePath = "$photoPath/image"
    $thumbPath = "$photoPath/thumbnail"
    Assert-Smoke ($uploaded.title -ceq $fixture -and $uploaded.description -ceq $description -and
        $uploaded.memoryDate -ceq $memoryDate -and $uploaded.categoryId -eq $ids.category -and
        $uploaded.category.id -eq $ids.category -and $uploaded.category.name -ceq $fixture -and
        $uploaded.imageUrl -ceq $imagePath -and $uploaded.thumbnailUrl -ceq $thumbPath) 'Uploaded photo metadata differed.'
    Write-Host "PASS  $step"

    $step = 'Read full WebP and thumbnail as admin'
    Invoke-SmokeRequest $admin GET $imagePath 200 -WebP
    Invoke-SmokeRequest $admin GET $thumbPath 200 -WebP
    Write-Host "PASS  $step"

    $step = 'Filter photos by temporary category'
    $filterPath = "/api/photos?categoryId=$($ids.category)"
    $filtered = @(Invoke-SmokeRequest $admin GET $filterPath 200)
    Assert-Smoke ($filtered.Count -eq 1 -and $filtered[0].id -eq $ids.photo) 'Filter did not return exactly the fixture photo.'
    Write-Host "PASS  $step"

    $step = 'Modify photo metadata'
    $editedTitle = "$fixture edited"
    $edited = Invoke-SmokeRequest $admin PATCH $photoPath 200 -Json @{ title = $editedTitle; description = $null }
    Assert-Smoke ($edited.id -eq $ids.photo -and $edited.title -ceq $editedTitle -and
        $null -eq $edited.description -and $edited.memoryDate -ceq $memoryDate -and
        $edited.categoryId -eq $ids.category) 'Photo PATCH did not preserve or clear the expected fields.'
    Write-Host "PASS  $step"

    $step = 'Pair and verify a separate tablet session'
    $link = Invoke-SmokeRequest $admin POST '/api/auth/link-codes' 201
    Assert-Smoke ($link.code -cmatch '^\d{8}$') 'Expected an eight-digit pairing code.'
    $pending = 'tablet'
    try {
        $paired = Invoke-SmokeRequest $tablet POST '/api/auth/pair' 201 -Json @{ code = $link.code; name = $fixture }
        $ids.tablet = Get-FixtureId $paired
        $pending = $null
    } finally {
        $link = $null
    }
    $tabletIdentity = Invoke-SmokeRequest $tablet GET '/api/auth/me' 200
    $adminIdentity = Invoke-SmokeRequest $admin GET '/api/auth/me' 200
    Assert-Smoke ($paired.role -ceq 'DEVICE' -and $tabletIdentity.role -ceq 'DEVICE' -and
        $tabletIdentity.id -eq $ids.tablet -and $tabletIdentity.familyId -eq $identity.familyId -and
        $adminIdentity.role -ceq 'ADMIN' -and $adminIdentity.id -eq $identity.id) 'Admin and tablet sessions did not match the expected actor and family.'
    Write-Host "PASS  $step"

    $step = 'Tablet reads categories, photo metadata, and both WebPs'
    $tabletCategory = Invoke-SmokeRequest $tablet GET $categoryPath 200
    $tabletPhoto = Invoke-SmokeRequest $tablet GET $photoPath 200
    Assert-Smoke ($tabletCategory.id -eq $ids.category -and $tabletPhoto.id -eq $ids.photo -and
        $tabletPhoto.title -ceq $editedTitle -and $null -eq $tabletPhoto.description) 'Tablet did not see the saved fixtures.'
    Invoke-SmokeRequest $tablet GET $imagePath 200 -WebP
    Invoke-SmokeRequest $tablet GET $thumbPath 200 -WebP
    Write-Host "PASS  $step"

    $step = 'Reject tablet writes and unauthenticated media reads'
    Invoke-SmokeRequest $tablet PATCH $photoPath 403 -Json @{ title = "$fixture forbidden edit" }
    Invoke-SmokeRequest $tablet PATCH $categoryPath 403 -Json @{ name = "$fixture forbidden edit" }
    Invoke-SmokeRequest $anonymous GET $imagePath 401
    Invoke-SmokeRequest $anonymous GET $thumbPath 401
    Write-Host "PASS  $step"

    $step = 'Revoke the tablet and deny its media reads'
    Invoke-SmokeRequest $admin DELETE "/api/devices/$($ids.tablet)" 204
    $ids.Remove('tablet')
    Invoke-SmokeRequest $tablet GET $imagePath 401
    Invoke-SmokeRequest $tablet GET $thumbPath 401
    Write-Host "PASS  $step"

    $step = 'Delete category and verify the photo survives'
    Invoke-SmokeRequest $admin DELETE $categoryPath 204
    $ids.Remove('category')
    Invoke-SmokeRequest $admin GET $categoryPath 404
    $detached = Invoke-SmokeRequest $admin GET $photoPath 200
    Assert-Smoke ($detached.id -eq $ids.photo -and $detached.title -ceq $editedTitle -and
        $null -eq $detached.categoryId -and $null -eq $detached.category) 'The photo was not preserved and detached.'
    Invoke-SmokeRequest $admin GET $imagePath 200 -WebP
    Invoke-SmokeRequest $admin GET $thumbPath 200 -WebP
    Write-Host "PASS  $step"

    $step = 'Delete photo and verify its media is inaccessible'
    Invoke-SmokeRequest $admin DELETE $photoPath 204
    $ids.Remove('photo')
    Invoke-SmokeRequest $admin GET $photoPath 404
    Invoke-SmokeRequest $admin GET $imagePath 404
    Invoke-SmokeRequest $admin GET $thumbPath 404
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
    foreach ($kind in 'tablet', 'photo', 'category') {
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
    Write-Host "FAIL  T03 smoke test. Use the fixture marker above if cleanup needs review."
    exit 1
}
Write-Host 'PASS  T03 smoke test'
exit 0
