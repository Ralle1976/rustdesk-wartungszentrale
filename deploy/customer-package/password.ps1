# The generator of the permanent password. It lives in its own file so that it
# can be tested without running the installation.
# Dot-source it: . (Join-Path $PSScriptRoot 'password.ps1')

function Get-PasswordChar {
    # Maps a random byte to a character of the alphabet. Bytes that would make
    # the first characters of the alphabet more likely are dropped, so that
    # every character is equally likely. Returns nothing for such a byte.
    param([int] $Byte, [string] $Alphabet)
    $limit = 256 - (256 % $Alphabet.Length)
    if ($Byte -lt 0 -or $Byte -ge $limit) { return $null }
    return $Alphabet[$Byte % $Alphabet.Length]
}

function New-Password {
    # 20 characters without look-alikes and without characters that need quoting.
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
    $chars = New-Object System.Collections.Generic.List[char]
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        while ($chars.Count -lt 20) {
            $bytes = New-Object byte[] 32
            $rng.GetBytes($bytes)
            foreach ($byte in $bytes) {
                $char = Get-PasswordChar -Byte $byte -Alphabet $alphabet
                if ($null -ne $char) { $chars.Add($char) }
                if ($chars.Count -ge 20) { break }
            }
        }
    } finally {
        $rng.Dispose()
    }
    return -join $chars
}
