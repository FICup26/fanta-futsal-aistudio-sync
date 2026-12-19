from pathlib import Path
from io import BytesIO
from PIL import Image, ImageOps
import requests

assets = {
 'luizinho':'https://content-s3.tuttocampo.it/Players/120/8459948.png?v=5',
 'marcelinho':'https://content-s3.tuttocampo.it/Players/120/7276306.png?v=8',
 'japa-vieira':'https://content-s3.tuttocampo.it/Players/120/7268125.png?v=6',
 'taborda-dudu':'https://content-s3.tuttocampo.it/Players/120/10439885.png?v=2',
 'turmena':'https://napolifutsal.net/wp-content/uploads/2026/09/TURMENA-1024x1024.png',
 'rafinha':'https://content-s3.tuttocampo.it/Players/120/8249383.png?v=5',
 'albertico':'https://metacatania.it/wp-content/uploads/2026/07/Screenshot_20260717_141647_Snapseed.jpg',
 'everton-luiz':'https://content-s3.tuttocampo.it/Players/120/10113970.png?v=4',
 'podda':'https://metacatania.it/wp-content/uploads/2022/09/Podda2.png',
 'fortino':'https://www.roma1927futsal.it/images/Fortino_27.jpg',
 'club-came':'https://content-s3.tuttocampo.it/Teams/120/1009710.png?v=7',
 'club-sandro':'https://divisionecalcioa5.it/wp-content/uploads/2024/09/Sandro-Abate.png',
 'club-capurso':'https://divisionecalcioa5.it/wp-content/uploads/2024/09/Logo-Bulldog-Capurso-1024x1024.jpg',
 'club-napoli':'https://napolifutsal.net/wp-content/uploads/2021/11/Logo-Napoli-Futsal.png',
 'club-petrarca':'https://content-s3.tuttocampo.it/Teams/120/1029517.png?v=7',
 'club-catania':'https://metacatania.it/wp-content/uploads/2020/09/MetaCatania_Logo_2025.png',
 'club-roma':'https://www.roma1927futsal.it/images/logo_header_2627.png',
}
out=Path('/workspace/fanta-futsal-preview-immagini/assets')
s=requests.Session(); s.headers.update({'User-Agent':'Mozilla/5.0'})
failed=[]
for key,url in assets.items():
    try:
        r=s.get(url,timeout=35); r.raise_for_status()
        im=ImageOps.exif_transpose(Image.open(BytesIO(r.content)))
        im.thumbnail((256,256),Image.Resampling.LANCZOS)
        if im.mode not in ('RGBA','RGB'): im=im.convert('RGBA' if 'transparency' in im.info else 'RGB')
        path=out/(key+'.webp'); im.save(path,'WEBP',quality=82,method=5)
        print(key, im.size, path.stat().st_size, 'bytes')
    except Exception as e:
        failed.append(key); print(key,'ERRORE',type(e).__name__,str(e)[:160])
if failed: raise SystemExit('Asset non scaricati: '+', '.join(failed))
