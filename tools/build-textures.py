"""Builds the footballer textures from the Microsoft Rocketbox avatars (MIT licence).

    python tools/build-textures.py <dir with one folder per avatar> [out dir]      needs Pillow and numpy

  kit-shade.webp   how light or dark each point of the kit, skin and boots is, without any colour or logo
  kit-normal.webp  cloth folds, laces, veins
  face-N.webp      skin and hair of face N          face-N-n.webp  its relief
  face-N-m.webp    red = skin, green = hair (so both can be tinted)     hair-N.webp  hair cards with alpha
Normal maps are stored with green pointing down the image, which is what three.js wants when flipY is off.
"""
import glob, json, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image

SRC = sys.argv[1]; HERE = os.path.dirname(os.path.abspath(__file__)); OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, '..', 'assets', 'players')
os.makedirs(OUT, exist_ok=True); META = json.load(open(os.path.join(HERE, '..', 'assets', 'player.json'), encoding='utf8'))
def tga(avatar, kind):
    f = glob.glob(os.path.join(SRC, avatar, f'*_{kind}.tga')); return Image.open(f[0]) if f else None
arr = lambda im: np.asarray(im.convert('RGB'), np.float32) / 255
lin = lambda a: np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
srgb = lambda a: np.where(a <= .0031308, a * 12.92, 1.055 * np.clip(a, 0, None) ** (1 / 2.4) - .055)
def save(a, name, size, q, **k):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)); im = im.resize((size, size), Image.LANCZOS) if im.size[0] != size else im
    im.save(os.path.join(OUT, name), quality=q, method=6, **k); return os.path.getsize(os.path.join(OUT, name))
def blur(a, s):
    F = np.fft.rfft2(a, axes=(0, 1)); y = np.fft.fftfreq(a.shape[0])[:, None]; x = np.fft.rfftfreq(a.shape[1])[None]; g = np.exp(-2 * (np.pi * s) ** 2 * (x * x + y * y)); return np.fft.irfft2(F * (g[..., None] if a.ndim == 3 else g), a.shape[:2], axes=(0, 1)).astype(np.float32)
step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
def normals(im):
    """unit normals with green down; the sign is read from the map itself (a height field has no curl)"""
    n = arr(im) * 2 - 1; c = np.gradient(n[..., 0], axis=0).ravel() @ np.gradient(n[..., 1], axis=1).ravel()
    if c < 0: n[..., 1] *= -1
    n[..., 2] = np.maximum(n[..., 2], .2); return n / np.linalg.norm(n, axis=2, keepdims=True), c > 0
def height(n):
    gx, gy = -n[..., 0] / n[..., 2], -n[..., 1] / n[..., 2]; H, W = gx.shape; wx = 2j * np.pi * np.fft.rfftfreq(W)[None]; wy = 2j * np.pi * np.fft.fftfreq(H)[:, None]; d = np.abs(wx) ** 2 + np.abs(wy) ** 2; d[0, 0] = 1
    return np.fft.irfft2((np.conj(wx) * np.fft.rfft2(gx) + np.conj(wy) * np.fft.rfft2(gy)) / d, (H, W)).astype(np.float32)

# ---------------------------------------------------------------- kit
def kit():
    A, Bt = 'Sports_Male_03', 'Sports_Male_02'; col, ncol = lin(arr(tga(A, 'body_color'))), lin(arr(tga(Bt, 'body_color'))); n, down = normals(tga(A, 'body_normal')); nb, _ = normals(tga(Bt, 'body_normal')); S = col.shape[0]
    v, u = np.mgrid[0:S, 0:S].astype(np.float32) / S; m = np.minimum(u, 1 - u)                                   # the layout is symmetrical left to right
    boots = ((v > .845) & (v < .90) & (m > .2215) & (m < .352)) | ((v >= .90) & (m > np.where(v < .935, .2215, .2105)) & (m < .43)) | ((v > .69) & (v <= .845) & (m > np.interp(v, [.69, .845], [.2485, .2235])) & (m < .335)); arms = (v > .57) & (m < .295) & ~boots; thigh = (v > .2055) & (v < .312) & (m < .285)
    box = (slice(int(.02 * S), int(.90 * S)), slice(int(.355 * S), int(.645 * S))); w = np.lib.stride_tricks.sliding_window_view(np.pad(n[box], ((0, 0), (8, 8), (0, 0)), 'edge'), 17, axis=1); n[box] = np.median(w, axis=-1)  # thin upright seams of the original stripes
    n /= np.linalg.norm(n, axis=2, keepdims=True); n[boots] = nb[boots]; h = height(n); fold = h - blur(h, 26); fine = h - blur(h, 6); cloth = 1 + np.clip(fold / 8.5, -.22, .10) + np.clip(fine / 5, -.13, .07)
    grain = np.random.default_rng(3).normal(0, 1, (S, S)).astype(np.float32); cloth *= 1 + .022 * (grain - blur(grain, 1.2)); shade = np.repeat(cloth[..., None], 3, 2)
    def skin_ratio(mask, core):
        mean = np.median(col[core], axis=0); r = col / mean; r = r / np.maximum(.25, blur(np.where(mask[..., None], r, 1), 90)) ** .55; return np.clip(r, .25, 1.9)
    r = skin_ratio(arms | thigh, (v > .66) & (v < .80) & (m > .06) & (m < .20)); shade[arms | thigh] = r[arms | thigh]
    g = ncol.mean(2); shade[boots] = np.clip(g / .60, .012, 1.25)[boots][:, None]
    print('kit', 'green down in source' if down else 'green up in source', save(np.sqrt(shade) / 1.5, 'kit-shade.webp', 2048, 80) >> 10, 'KB', save(n * .5 + .5, 'kit-normal.webp', 1024, 88) >> 10, 'KB')

# ---------------------------------------------------------------- faces
def face(i):
    H = META['heads'][i]
    raw = arr(tga(H['name'], 'head_color')).copy(); S = raw.shape[0]; empty = raw.max(2) < .02; top = int(.50 * S)  # carry the neck on downwards: other head shapes reach further than this skin
    for x in range(S):
        end = int((.59 if x < .225 * S else .83 if x < .36 * S else 1) * S); e = empty[top:end, x]; run = np.flatnonzero(np.convolve(e, np.ones(24), 'valid') > 23.5)  # a long empty stretch, not just dark stubble
        if len(run): y = top + run[0]; full = np.flatnonzero(~e[run[0]:]); end = min(end, y + full[0]) if len(full) else end; raw[y - 6:end, x] = raw[max(0, y - 40):y - 6, max(0, x - 5):x + 6].mean((0, 1))
    c = lin(raw); v, u = np.mgrid[0:S, 0:S].astype(np.float32) / S; L = np.log(np.maximum(c, .002)); box = lambda x0, x1, y0, y1: (u > x0) & (u < x1) & (v > y0) & (v < y1)
    sk = np.median(L[box(.36, .44, .33, .40) | box(.56, .64, .33, .40)], axis=0); hr = np.median(L[box(.05, .20, .10, .26) | box(.80, .95, .10, .26)], axis=0); d = sk - hr; w = np.array([1, 1, 1.0]) if np.linalg.norm(d) > .9 else np.array([.5, 1, 2.2]); t = ((L - hr) * w) @ (d * w) / ((d * w) @ (d * w)); t = blur(t.astype(np.float32), 2.5)
    skin = step(.30, .66, t); eye = np.hypot((u - .264) / .085, (v - .925) / .09) < 1; red = c[..., 0] > 2.2 * np.maximum(c[..., 1], .004); inside = (v > .592) & (u < .23); mouth = inside & (blur(red.astype(np.float32), 8) > .25) if i == 2 else inside
    other = eye | mouth; socket = (np.hypot((u - .43) / .035, (v - .283) / .014) < 1) | (np.hypot((u - .57) / .035, (v - .283) / .014) < 1); skin[socket | (v > .56)] = 1; skin[inside & (red | (L.sum(2) < -10))] = 0; skin[(v > .56) & (t < .35) & (i == 2) & ((u < .36) | (u > .60)) & (v > .64)] = 0; skin[other] = 0; hair = 1 - skin; hair[other] = 0
    neck = box(.06, .94, .47, .53) & (skin > .95); q = np.median(c[neck], axis=0); tone = [round(float(x), 4) for x in srgb(q)]
    nn, _ = normals(tga(H['name'], 'head_normal')); k = save(raw, f'face-{i}.webp', 1024, 84), save(nn * .5 + .5, f'face-{i}-n.webp', 512, 84), save(np.dstack([skin, hair, np.zeros_like(skin)]), f'face-{i}-m.webp', 256, 80); o = tga(H['name'], 'opacity_color'); z = 0
    if o is not None: o = o.convert('RGBA').resize((1024 if i == 2 else 512,) * 2, Image.LANCZOS); f = os.path.join(OUT, f'hair-{i}.webp'); o.save(f, quality=82, method=6, exact=True); z = os.path.getsize(f)
    print(i, H['name'].ljust(17), [x >> 10 for x in k], z >> 10, 'KB', 'skin', tone, flush=True); return tone

if __name__ == '__main__':
    with ProcessPoolExecutor(min(6, os.cpu_count() or 1)) as ex:
        k = ex.submit(kit); tone = list(ex.map(face, range(len(META['heads'])))); k.result()
    json.dump({'tone': tone}, open(os.path.join(OUT, 'faces.json'), 'w')); print('total', sum(os.path.getsize(f) for f in glob.glob(OUT + '/*')) >> 10, 'KB')
