# Common-password blocklist

`common-passwords.txt` is derived from SecLists
(<https://github.com/danielmiessler/SecLists>), file
`Passwords/Common-Credentials/xato-net-10-million-passwords-1000000.txt`
(SHA-256 `424a3e03a17df0a2bc2b3ca749d81b04e79d59cb7aeec8876a5a3f308d0caf51`,
downloaded 2026-12-13).

SecLists is distributed under the MIT License, Copyright (c) 2018 Daniel Miessler.

## How the file was derived

Because the minimum password length is 15, only entries that could ever be
accepted are kept. Each source line was:

1. normalized with Unicode NFKC (the same normalization applied to passwords),
2. lower-cased,
3. kept only if it is 15–128 characters long and printable,
4. de-duplicated and sorted.

Result: 10,898 entries. Matching in `passwords.py` is case-insensitive and
also tries the password with whitespace removed.

## Refreshing

Download the newest version of the same SecLists file into an empty temporary
folder, re-run the derivation above, and update the hash, date and count here.
