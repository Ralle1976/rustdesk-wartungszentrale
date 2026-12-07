# Tests the generator of the permanent password. Run it on a Windows system:
#   powershell -ExecutionPolicy Bypass -File tests\new-password.test.ps1
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'password.ps1')

# The alphabet, exactly as password.ps1 carries it. The contract test of the repository
# (tests/install-script.test.mjs) checks that both spellings are the same.
$Alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
$Failures = 0

function Assert-True {
    param([bool] $Condition, [string] $Message)
    if ($Condition) {
        "  ok   $Message"
    } else {
        $script:Failures++
        "  FAIL $Message"
    }
}

Assert-True ($Alphabet.Length -eq 55) 'the alphabet has 55 characters'

# The look-alikes are not in the alphabet: nobody mistypes an I for a 1 or an l.
foreach ($LookAlike in @('I', 'O', 'i', 'l', 'o', '0', '1')) {
    Assert-True (-not $Alphabet.Contains($LookAlike)) "the alphabet does not carry the look-alike $LookAlike"
}

# The number of bytes that are used must divide by the length of the alphabet.
# A remainder would make the first characters of the alphabet more likely. The
# numbers follow from the alphabet: 256 = 4*55 + 36.
$Limit = 256 - (256 % $Alphabet.Length)
Assert-True ((256 % $Alphabet.Length) -eq 36) '36 bytes fall out of the alphabet'
Assert-True ((256 - $Limit) -eq 36) 'the limit leaves 36 bytes out'
Assert-True ($Limit -eq 220) 'the limit is 220'

# Every byte below the limit maps to a character of the alphabet.
$Mapped = $true
for ($byte = 0; $byte -lt $Limit; $byte++) {
    $char = Get-PasswordChar -Byte $byte -Alphabet $Alphabet
    if ($null -eq $char -or $Alphabet.IndexOf($char) -lt 0) { $Mapped = $false; break }
}
Assert-True $Mapped 'every byte below the limit maps to a character of the alphabet'

# Every byte above the limit is dropped, otherwise the first characters of the
# alphabet would be more likely than the others.
$Dropped = $true
for ($byte = $Limit; $byte -lt 256; $byte++) {
    if ($null -ne (Get-PasswordChar -Byte $byte -Alphabet $Alphabet)) { $Dropped = $false; break }
}
Assert-True $Dropped 'every byte above the limit is dropped'

# The characters are evenly spread over the alphabet: every character of the
# alphabet is reachable from a byte.
$Seen = @{}
for ($byte = 0; $byte -lt $Limit; $byte++) {
    $Seen[(Get-PasswordChar -Byte $byte -Alphabet $Alphabet)] = $true
}
Assert-True ($Seen.Count -eq $Alphabet.Length) 'every character of the alphabet is reachable'

# The password itself.
$Password = New-Password
Assert-True ($Password.Length -eq 20) 'the password has 20 characters'
$OnlyAlphabet = $true
foreach ($char in $Password.ToCharArray()) {
    if ($Alphabet.IndexOf($char) -lt 0) { $OnlyAlphabet = $false }
}
Assert-True $OnlyAlphabet 'the password uses only the characters of the alphabet'

$Different = 0
for ($i = 0; $i -lt 50; $i++) {
    if ((New-Password) -ne $Password) { $Different++ }
}
Assert-True ($Different -eq 50) 'two passwords are never the same'

''
if ($Failures -eq 0) {
    'TEST_OK'
    exit 0
} else {
    "TEST_ERROR: $Failures assertion(s) failed"
    exit 1
}
