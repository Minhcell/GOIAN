import os
p = 'app/src/main/assets/core.js'
s = open(p).read()
pub = os.environ.get('PUB', '').strip()
if pub:
    s = s.replace('__UNLOCKPUB__', pub)
    open(p, 'w').write(s)
    print('Kich hoat: BAT (da chen khoa cong khai)')
else:
    print('Kich hoat: TAT (chua dat secret UNLOCK_PUBKEY)')
