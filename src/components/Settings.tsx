import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Mode, ModeChoice } from '../types';
import { APP_VERSION, MODE_LABEL, STATIONS, stationProfile, type StationKey } from '../config/defaults';
import { useStore } from '../state/store';
import { defaultPrefs, MAX_FAVORITES, prefs, updatePrefs, type FavoritePlaylist, type OverrideDuration, type Prefs } from '../state/prefs';
import { chooseMode, departuresP, deviationsP, DEMO, modeChoice, offline, playbackP, settingsFocus, changeStation, weatherP, playlists, loadPlaylists, favoriteTiles, toggleFavorite } from '../state/app';
import { beginLogin, configureSpotify, disconnect, grantedScopes, listDevices, type SpeakerOption, missingScopes, RECONNECT_MSG, redirectUri, spotifyConn, spotifyError } from '../services/spotify';
import { fully, fullyWifi, wifiName } from '../services/brightness';
import { formatTime } from '../utils/time';
import { Overlay } from './Views';

function Row({ label, children, id }: { label: string; children: ComponentChildren; id?: string }) {
  return <div class="set-row"><label for={id}>{label}</label>{children}</div>;
}

const ago = (t: number | null) => (t ? formatTime(t) : '–');

/** Default speaker: chosen from the devices Spotify sees. Saved by name, because Cast device ids change. */
function SpeakerPicker({ value, connected, onChange }: { value: string; connected: boolean; onChange: (v: string) => void }) {
  const [list, setList] = useState<SpeakerOption[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    if (DEMO) { setList([{ name: 'Living Room speaker', type: 'CastAudio', active: true, restricted: false }, { name: 'Köket', type: 'Speaker', active: false, restricted: false }, { name: 'iPhone', type: 'Smartphone', active: false, restricted: false }]); return; }
    if (!connected) return;
    setErr(null);
    listDevices().then(setList).catch((e) => setErr(e instanceof Error ? e.message : 'Fel'));
  };
  useEffect(load, [connected]);
  const names = (list ?? []).map((d) => d.name);
  const missing = !names.some((n) => n.toLocaleLowerCase('sv-SE') === value.toLocaleLowerCase('sv-SE'));
  return (
    <>
      <Row label="Standardhögtalare" id="s-spk">
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <select id="s-spk" value={value} onChange={(e) => onChange((e.currentTarget as HTMLSelectElement).value)}>
            {missing && <option value={value}>{value} (syns inte just nu)</option>}
            {(list ?? []).map((d) => (
              <option key={d.name} value={d.name} disabled={d.restricted}>{d.name}{d.active ? ' · spelar' : ''}{d.restricted ? ' · kan inte styras' : ''}</option>
            ))}
          </select>
          <button class="btn" onClick={load} disabled={!connected && !DEMO}>Sök</button>
        </div>
      </Row>
      {err && <div class="sp-error">{err}</div>}
      {list && missing && (
        <div class="note">{value} syns inte för Spotify just nu. Google-högtalare dyker ofta upp först när de har använts från Spotify-appen en gång, tryck sedan Sök.</div>
      )}
    </>
  );
}

/** Starred playlists: shared with the stars in the Spotify view. The first four are the quick buttons. */
function FavoritePicker({ favorites }: { favorites: FavoritePlaylist[] }) {
  const st = useStore(playlists);
  useEffect(() => { void loadPlaylists(); }, []);
  const extra = favoriteTiles(st, favorites).filter((f) => !(st.list ?? []).some((p) => p.id === f.id));
  const rows = [...extra, ...(st.list ?? [])];
  return (
    <div class="fav">
      <div class="fav-head">
        <span>Favoriter ({favorites.length}/{MAX_FAVORITES}). De fyra första blir snabbknappar{favorites.length ? '' : ', annars dina fyra första spellistor'}.</span>
        <button class="btn" onClick={() => loadPlaylists(true)}>Hämta spellistor</button>
      </div>
      {st.error && <div class="sp-error">{st.error}</div>}
      <div class="fav-list">
        {rows.map((pl) => {
          const on = favorites.some((f) => f.id === pl.id);
          return (
            <label key={pl.id} class={'fav-item' + (on ? ' on' : '')}>
              <input type="checkbox" checked={on} disabled={!on && favorites.length >= MAX_FAVORITES} onChange={() => toggleFavorite(pl)} />
              {pl.name}
            </label>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Text/number field that keeps its own draft while focused and commits on blur or Enter.
 * Background refreshes (weather, SL, Spotify polls) re-render Settings every few seconds; a field bound
 * directly to the stored preference would be reset to the stored value mid-typing (the bug seen on the frame).
 */
function Field({ id, value, onCommit, type = 'text', inputMode, placeholder }: {
  id: string; value: string; onCommit: (v: string) => void;
  type?: 'text' | 'number'; inputMode?: 'text' | 'numeric' | 'decimal'; placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(value); }, [value]);
  const commit = () => { editing.current = false; if (draft !== value) onCommit(draft); };
  return (
    <input id={id} type={type as 'text'} inputMode={inputMode} placeholder={placeholder} value={draft}
      autoComplete="off" autoCapitalize="off" autoCorrect="off" spellcheck={false}
      onFocus={() => { editing.current = true; }}
      onInput={(e) => setDraft((e.currentTarget as HTMLInputElement).value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} />
  );
}

export function Settings() {
  const p = useStore(prefs);
  useEffect(() => {
    if (settingsFocus.get() !== 'spotify') return;
    settingsFocus.set(null);
    document.getElementById('set-spotify')?.scrollIntoView({ block: 'start' });
  }, []);
  const choice = useStore(modeChoice);
  const conn = useStore(spotifyConn);
  const spErr = useStore(spotifyError);
  const isOffline = useStore(offline);
  const w = useStore(weatherP.state);
  const d = useStore(departuresP.state);
  const v = useStore(deviationsP.state);
  const s = useStore(playbackP.state);
  const [confirmReset, setConfirmReset] = useState(false);
  const set = (fn: (x: Prefs) => void) => updatePrefs(fn);
  const numIn = (val: number | null, fn: (n: number | null) => void, min: number, max: number, id: string, allowEmpty = false) => (
    <Field id={id} type="number" inputMode="numeric" value={val === null ? '' : String(val)}
      onCommit={(raw) => {
        if (raw.trim() === '' && allowEmpty) return fn(null);
        const n = Number(raw);
        if (isFinite(n) && n >= min && n <= max) fn(n);
      }} />
  );

  return (
    <Overlay title="Inställningar" meta={`Version ${APP_VERSION}${DEMO ? ' · demoläge' : ''}`}>
      <div class="settings">
        <div class="set-group">
          <h3>Utseende</h3>
          <Row label="Visningsläge" id="s-mode">
            <select id="s-mode" value={choice} onChange={(e) => chooseMode((e.currentTarget as HTMLSelectElement).value as ModeChoice)}>
              {(['auto', 'morning', 'day', 'evening', 'night'] as ModeChoice[]).map((m) => <option value={m} key={m}>{MODE_LABEL[m]}</option>)}
            </select>
          </Row>
          {(['morning', 'day', 'evening', 'night'] as Mode[]).map((m) => (
            <Row label={`${MODE_LABEL[m]} börjar`} id={'s-' + m} key={m}>
              <input id={'s-' + m} type="time" value={p.schedule[m]}
                onChange={(e) => set((x) => { x.schedule[m] = (e.currentTarget as HTMLInputElement).value; })} />
            </Row>
          ))}
          <Row label="Kväll börjar vid solnedgång" id="s-sunset">
            <input id="s-sunset" type="checkbox" checked={p.sunsetEvening} onChange={(e) => set((x) => { x.sunsetEvening = (e.currentTarget as HTMLInputElement).checked; })} />
          </Row>
          <Row label="Manuellt läge gäller" id="s-dur">
            <select id="s-dur" value={p.overrideDuration} onChange={(e) => set((x) => { x.overrideDuration = (e.currentTarget as HTMLSelectElement).value as OverrideDuration; })}>
              <option value="none">Tills Auto väljs</option>
              <option value="30">30 minuter</option>
              <option value="60">60 minuter</option>
              <option value="next">Till nästa schemabyte</option>
            </select>
          </Row>
          <Row label="Natt: tillbaka till vila efter (s)" id="s-nto">
            {numIn(p.nightTimeoutSec, (n) => set((x) => { x.nightTimeoutSec = n ?? 60; }), 15, 900, 's-nto')}
          </Row>
          <Row label="Mjukvarudimning" id="s-soft">
            <input id="s-soft" type="checkbox" checked={p.softwareDim} onChange={(e) => set((x) => { x.softwareDim = (e.currentTarget as HTMLInputElement).checked; })} />
          </Row>
          <Row label={`Skärmljus via Fully ${fully() ? '(tillgängligt)' : '(ej tillgängligt)'}`} id="s-fully">
            <input id="s-fully" type="checkbox" checked={p.fullyBrightness} disabled={!fully()} onChange={(e) => set((x) => { x.fullyBrightness = (e.currentTarget as HTMLInputElement).checked; })} />
          </Row>
          {p.fullyBrightness && (['morning', 'day', 'evening', 'night'] as Mode[]).map((m) => (
            <Row label={`Skärmljus ${MODE_LABEL[m].toLowerCase()} (%)`} id={'s-b' + m} key={m}>
              {numIn(p.brightness[m], (n) => set((x) => { x.brightness[m] = n ?? 50; }), 1, 100, 's-b' + m)}
            </Row>
          ))}
        </div>

        <div class="set-group">
          <h3>Tunnelbana</h3>
          <Row label="Station" id="s-st">
            <select id="s-st" value={p.transport.station} onChange={(e) => changeStation((e.currentTarget as HTMLSelectElement).value as StationKey)}>
              {Object.values(STATIONS).map((s) => <option key={s.key} value={s.key}>{s.name} – {s.lineLabel}</option>)}
            </select>
          </Row>
          <Row label="SL site-ID" id="s-site">
            <span id="s-site" class="val num">{stationProfile(p.transport.station).siteId} · linje {stationProfile(p.transport.station).lines.join(', ')}</span>
          </Row>
          <Row label="Riktning" id="s-dir">
            <select id="s-dir" value={String(p.transport.directionCode ?? '')} onChange={(e) => {
              const val = (e.currentTarget as HTMLSelectElement).value;
              set((x) => { x.transport.directionCode = val === '' ? null : Number(val); });
            }}>
              <option value="">Mot T-Centralen (automatiskt)</option>
              <option value="1">Riktningskod 1</option>
              <option value="2">Riktningskod 2</option>
            </select>
          </Row>
          <Row label="Antal avgångar" id="s-cnt">{numIn(p.transport.count, (n) => set((x) => { x.transport.count = n ?? 4; }), 1, 4, 's-cnt')}</Row>
          <Row label="Gångtid till stationen (min, tomt = av)" id="s-walk">
            {numIn(p.transport.walkMin, (n) => set((x) => { x.transport.walkMin = n; }), 1, 60, 's-walk', true)}
          </Row>
          <Row label="Säkerhetsmarginal (min)" id="s-marg">{numIn(p.transport.marginMin, (n) => set((x) => { x.transport.marginMin = n ?? 2; }), 0, 15, 's-marg')}</Row>
          <Row label="Proxy-URL (tomt = direkt mot SL)" id="s-proxy">
            <Field id="s-proxy" placeholder="https://…" value={p.transport.proxyBase}
              onCommit={(v) => set((x) => { x.transport.proxyBase = v.trim(); })} />
          </Row>
        </div>

        <div class="set-group">
          <h3>Väder</h3>
          <Row label="Platsnamn" id="s-wn">
            <Field id="s-wn" value={p.weather.name} onCommit={(v) => set((x) => { x.weather.name = v.trim(); })} />
          </Row>
          <Row label="Latitud" id="s-lat">
            <Field id="s-lat" inputMode="decimal" value={String(p.weather.lat)} onCommit={(v) => { const n = Number(v.replace(',', '.')); if (v.trim() && isFinite(n)) set((x) => { x.weather.lat = n; }); }} />
          </Row>
          <Row label="Longitud" id="s-lon">
            <Field id="s-lon" inputMode="decimal" value={String(p.weather.lon)} onCommit={(v) => { const n = Number(v.replace(',', '.')); if (v.trim() && isFinite(n)) set((x) => { x.weather.lon = n; }); }} />
          </Row>
          <Row label="Temperaturenhet" id="s-unit">
            <select id="s-unit" value={p.weather.unit} onChange={(e) => { set((x) => { x.weather.unit = (e.currentTarget as HTMLSelectElement).value === 'F' ? 'F' : 'C'; }); weatherP.refresh(); }}>
              <option value="C">Celsius</option><option value="F">Fahrenheit</option>
            </select>
          </Row>
          <Row label="Uppdatera var (min)" id="s-wr">{numIn(p.weather.refreshMin, (n) => set((x) => { x.weather.refreshMin = n ?? 15; }), 10, 60, 's-wr')}</Row>
        </div>

        <div class="set-group" id="set-spotify">
          <h3>Spotify</h3>
          <Row label="Status" id="s-spst">
            <span class="val">{{ unconfigured: 'Ej konfigurerat', disconnected: 'Ej anslutet', connected: 'Anslutet', expired: 'Behöver anslutas igen' }[conn]}</span>
          </Row>
          <Row label="Client ID" id="s-cid">
            <Field id="s-cid" value={p.spotify.clientId} placeholder="32 tecken"
              onCommit={(v) => {
                const id = v.replace(/\s+/g, '');
                if (id && !/^[0-9a-zA-Z]{20,64}$/.test(id)) { spotifyError.set('Ogiltigt Client ID'); return; }
                spotifyError.set(null);
                set((x) => { x.spotify.clientId = id; });
                if (!DEMO) configureSpotify(id);
              }} />
          </Row>
          <Row label="Redirect URI" id="s-ru"><span class="val">{redirectUri()}</span></Row>
          {conn === 'connected' && <Row label="Behörigheter" id="s-scope"><span class="val" style={{ fontSize: '0.875rem' }}>{grantedScopes()}</span></Row>}
          <Row label="Aktiv enhet" id="s-dev"><span class="val">{s.data?.deviceName ?? '–'}</span></Row>
          <SpeakerPicker value={p.spotify.speaker} connected={conn === 'connected'} onChange={(v) => set((x) => { x.spotify.speaker = v; })} />
          {conn === 'connected' && <FavoritePicker favorites={p.spotify.favorites} />}
          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
            {conn !== 'connected' ? (
              <button class="btn solid" disabled={!p.spotify.clientId || DEMO} onClick={() => beginLogin().catch((e) => spotifyError.set(String(e.message)))}>
                {conn === 'expired' ? 'Anslut igen' : 'Anslut Spotify'}
              </button>
            ) : (
              <>
                <button class="btn" onClick={() => beginLogin().catch(() => undefined)} disabled={DEMO}>Anslut igen</button>
                <button class="btn danger" onClick={() => disconnect()}>Koppla från</button>
              </>
            )}
          </div>
          {conn === 'connected' && missingScopes() && !spErr?.startsWith(RECONNECT_MSG) && <div class="sp-error">{RECONNECT_MSG}</div>}
          {spErr && <div class="sp-error">{spErr}</div>}
        </div>

        <div class="set-group">
          <h3>System</h3>
          <Row label="Version" id="s-v"><span class="val">{APP_VERSION}</span></Row>
          <Row label="Nätverk" id="s-net"><span class="val">{isOffline ? 'Offline' : 'Online'}{wifiName() ? ` · ${wifiName()}` : ''}</span></Row>
          <Row label="Wi-Fi">
            {fullyWifi() ? (
              <button class="btn" onClick={() => { try { fullyWifi()!.openWifiSettings(); } catch { /* interface disabled */ } }}>Byt Wi-Fi-nätverk</button>
            ) : (
              <span class="val">Byts i Androids inställningar (knappen kräver Fully Kiosk med JavaScript-gränssnittet på)</span>
            )}
          </Row>
          <Row label="Väder senast" id="s-lw"><span class="val">{ago(w.updatedAt)}{w.error ? ` · ${w.error}` : ''}</span></Row>
          <Row label="Avgångar senast" id="s-ld"><span class="val">{ago(d.updatedAt)}{d.error ? ` · ${d.error}` : ''}</span></Row>
          <Row label="Störningar senast" id="s-lv"><span class="val">{ago(v.updatedAt)}{v.error ? ` · ${v.error}` : ''}</span></Row>
          <Row label="Spotify senast" id="s-ls"><span class="val">{ago(s.updatedAt)}{s.error ? ` · ${s.error}` : ''}</span></Row>
          <Row label="Visningsyta (CSS px)" id="s-vp"><span class="val num">{innerWidth}×{innerHeight} @ {devicePixelRatio}x</span></Row>
          <Row label="Webbläsare" id="s-ua"><span class="val" style={{ fontSize: '0.8125rem' }}>{navigator.userAgent}</span></Row>
          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
            <button class="btn" onClick={() => location.reload()}>Ladda om</button>
            {!confirmReset ? (
              <button class="btn danger" onClick={() => setConfirmReset(true)}>Återställ inställningar</button>
            ) : (
              <button class="btn danger" onClick={() => { prefs.set(defaultPrefs()); setConfirmReset(false); }}>Bekräfta återställning</button>
            )}
          </div>
          <p class="set-help">
            Data: SL via Trafiklab (Transport- och Deviations-API). Väder: Open-Meteo.com (CC BY 4.0). Musik: Spotify Web API.
            Typsnitt: Jost och DM Sans (SIL OFL). Ikoner: Lucide (ISC).
          </p>
        </div>
      </div>
    </Overlay>
  );
}
