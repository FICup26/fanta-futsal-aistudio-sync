import concurrent.futures, hashlib, io, json, re, time
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import requests
from bs4 import BeautifulSoup
from PIL import Image, ImageOps

BASE = Path(__file__).parent
ASSETS = BASE / 'assets' / 'catalog'
ASSETS.mkdir(parents=True, exist_ok=True)
SESSION = requests.Session()
SESSION.headers.update({'User-Agent':'Mozilla/5.0 (compatible; FantaFutsalPreview/1.0; public roster catalog)'})
SOURCE = 'https://divisionecalcioa5.it/serie-a/'
SEASON = '2026-27'

def get(url):
    r = SESSION.get(url, timeout=35)
    r.raise_for_status()
    return r

def image_download(item):
    url = item['url']
    try:
        r = get(url)
        if not r.headers.get('content-type','').lower().startswith('image/'):
            return item, None, 'not-image'
        im = Image.open(io.BytesIO(r.content))
        im = ImageOps.exif_transpose(im).convert('RGBA')
        if im.width < 32 or im.height < 32:
            return item, None, 'too-small'
        # Accurate duplicates can flag generic image placeholders; leave attribution/data source in JSON.
        digest = hashlib.sha256(im.resize((48,48)).tobytes()).hexdigest()
        size = (180,180) if item['kind']=='team' else (120,120)
        if item['kind'] == 'team':
            im = ImageOps.contain(im, size, method=Image.Resampling.LANCZOS)
            canvas = Image.new('RGBA', size, (255,255,255,0))
            canvas.alpha_composite(im, ((size[0]-im.width)//2, (size[1]-im.height)//2))
            im = canvas
        else:
            im = ImageOps.fit(im, size, method=Image.Resampling.LANCZOS, centering=(0.5,0.35))
        out = io.BytesIO(); im.save(out, 'WEBP', quality=78, method=5)
        path = ASSETS / f"{item['kind']}-{item['id']}.webp"
        path.write_bytes(out.getvalue())
        return item, {'path':f'assets/catalog/{path.name}','sha48':digest,'bytes':path.stat().st_size,'sourceBytes':len(r.content)}, None
    except Exception as e:
        return item, None, type(e).__name__ + ': ' + str(e)[:180]

page = BeautifulSoup(get(SOURCE).text, 'html.parser')
heading = next((h for h in page.find_all(['h1','h2','h3','h4','h5']) if 'classifica serie a' in h.get_text(' ',strip=True).lower()), None)
if not heading: raise RuntimeError('Classifica ufficiale non trovata')
standings = heading.find_next('table')
teams=[]
for row in standings.select('tbody tr'):
    link = row.select_one('a[href*="/team/"]')
    if not link: continue
    img = row.select_one('img[src*="/Teams/"]')
    name = link.get_text(' ',strip=True)
    href = requests.compat.urljoin(SOURCE, link.get('href',''))
    id_match = re.search(r'/Teams/(?:40|120)/(\d+)\.png', img.get('src','')) if img else None
    team_id = id_match.group(1) if id_match else re.sub(r'[^a-z0-9]+','-', name.lower()).strip('-')
    teams.append({'id':team_id,'name':name,'url':href,'logoSource':img.get('src') if img else None,'season':SEASON})
if len(teams) != 14: raise RuntimeError(f'Attese 14 squadre nella classifica, trovate {len(teams)}')

def parse_team(team):
    soup = BeautifulSoup(get(team['url']).text, 'html.parser')
    roster=[]; seen=set(); header_table=None
    for table in soup.find_all('table'):
        heads=[x.get_text(' ',strip=True).lower() for x in table.select('thead th')]
        if 'nome' in heads and 'ruolo' in heads and '#' in heads:
            header_table=table; break
    if not header_table:
        return team, [], 'tabella rosa non trovata'
    for row in header_table.select('tbody tr'):
        link=row.select_one('a[href*="player_id="]')
        cells=row.find_all('td',recursive=False)
        if not link or len(cells)<4: continue
        params=parse_qs(urlparse(link.get('href','')).query)
        pid=(params.get('player_id') or [''])[0]
        if not pid or pid in seen: continue
        seen.add(pid)
        photo=row.select_one('img[src*="/Players/"]')
        name=link.get_text(' ',strip=True)
        if name.isdigit():
            player_page=BeautifulSoup(get(requests.compat.urljoin(team['url'],link.get('href',''))).text,'html.parser')
            title=player_page.select_one('.tc-player-title')
            if title:
                real_name=re.sub(r'\s*#\s*\d+.*$', '', title.get_text(' ',strip=True)).strip()
                if real_name and not real_name.isdigit(): name=real_name
        role=cells[-2].get_text(' ',strip=True)
        number=cells[-1].get_text(' ',strip=True)
        roster.append({'id':pid,'name':name,'role':role or None,'number':number or None,'teamId':team['id'],'teamName':team['name'],'season':SEASON,'source':requests.compat.urljoin(team['url'],link.get('href','')),'photoSource':photo.get('src') if photo else None})
    return team, roster, None if roster else 'tabella presente ma senza giocatori'

with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    results=list(pool.map(parse_team, teams))
for t, roster, error in results:
    t['rosterCount']=len(roster); t['rosterError']=error
    t['players']=roster

photos=[]
for t in teams:
    if t['logoSource']:
        photos.append({'kind':'team','id':t['id'],'url':t['logoSource']})
    for p in t['players']:
        if p['photoSource']:
            photos.append({'kind':'player','id':p['id'],'url':p['photoSource']})
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    image_results=list(pool.map(image_download, photos))
image_meta={}
for item, meta, error in image_results:
    image_meta[(item['kind'],item['id'])]=(meta,error)

for t in teams:
    meta,err=image_meta.get(('team',t['id']),(None,'missing-logo'))
    t['logo']=meta['path'] if meta else None
    t['logoStatus']='verified' if meta else 'missing'
    t['logoError']=err if not meta else None
    for p in t['players']:
        meta,err=image_meta.get(('player',p['id']),(None,'missing-photo'))
        p['photo']=meta['path'] if meta else None
        p['photoStatus']='verified' if meta else 'missing'
        p['photoError']=err if not meta else None

# Exact repeated low-resolution source imagery is preserved as evidence, not silently claimed as a portrait.
checks={}
for t in teams:
    for p in t['players']:
        if p.get('photo'):
            img=Image.open(BASE / p['photo']).convert('RGB')
            digest=hashlib.sha256(img.resize((48,48)).tobytes()).hexdigest()
            checks.setdefault(digest,[]).append(p)
for group in checks.values():
    if len(group)>1:
        for p in group:
            p['photoDuplicateGroupSize']=len(group)

flat=[p for t in teams for p in t['players']]
ids=[p['id'] for p in flat]
report={
 'source':SOURCE,'season':SEASON,'retrievedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),
 'teamCount':len(teams),'playerCount':len(flat),'uniquePlayerIds':len(set(ids)),
 'teamLogoCount':sum(bool(t.get('logo')) for t in teams),'playerPhotoCount':sum(bool(p.get('photo')) for p in flat),
 'teams':teams,
 'notes':['Dati estratti dalle pagine ufficiali di Divisione Calcio a 5, stagione 2026-27.','Il catalogo è consultativo: ruoli, prezzi, crediti e statistiche fantasy non sono inventati.','Le immagini sono state verificate come file immagine e ottimizzate localmente; occorre verificare i diritti di riutilizzo.']
}
(BASE/'catalogo-serie-a-2026-27.json').write_text(json.dumps(report,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
print(json.dumps({k:v for k,v in report.items() if k!='teams'},ensure_ascii=False,indent=2))
print('ROSE:',[(t['name'],t['rosterCount'],t['logoStatus'],t['rosterError']) for t in teams])
print('MISSING PHOTOS:',[(p['name'],p['teamName'],p['photoError']) for p in flat if not p['photo']])
print('DUPLICATE PHOTO GROUPS:',[(len(g), [p['name'] for p in g]) for g in checks.values() if len(g)>1][:20])
