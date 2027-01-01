import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import { GROUNDS, groundColour } from '../lib/light';
import { SOURCE_INFO, usePrefs } from '../lib/prefs';
import { useNight } from '../lib/theme';
import { Button, Choice, IconButton, Sheet, Toggle } from './ui';

/** Settings for this listener only. Nobody else in the room is affected. */
export function PrefsSheet({ open, onClose, onTour }: { open: boolean; onClose: () => void; onTour?: () => void }) {
  const { quality, setQuality, sources, toggleSource, moveSource, light, setLight, lyricScript, setLyricScript, theme, setTheme, goDark, setGoDark } = usePrefs();
  const night = useNight();
  return (
    <Sheet open={open} onClose={onClose} title="Just for you" note="These change what you hear and see, not the room.">
      <section>
        <h3 className="font-serif mb-2 text-lg">Light or dark</h3>
        <Choice
          label="Light or dark"
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'auto', label: 'Like my device' },
            { value: 'day', label: 'Light' },
            { value: 'night', label: 'Dark' },
          ]}
        />
        {window.matchMedia('(pointer: coarse)').matches && (
          <div className="mt-2">
            <Toggle
              label="Black screen when I put it down"
              note="YouTube stops if the phone locks. This keeps it playing instead"
              checked={goDark}
              onChange={setGoDark}
            />
          </div>
        )}
      </section>

      <section className="mt-7">
        <h3 className="font-serif mb-2 text-lg">Sound quality</h3>
        <Choice
          label="Sound quality"
          value={quality}
          onChange={setQuality}
          options={[
            { value: 'best', label: 'Best there is' },
            { value: 'light', label: 'Save data' },
          ]}
        />
        <p className="mt-2 text-sm text-ink-3">
          {quality === 'best'
            ? 'Plays FLAC when a song has it. About 5 MB a minute.'
            : 'Plays the MP3 even when FLAC exists. Uploads always play as they are.'}
        </p>
      </section>

      <section className="mt-7">
        <h3 className="font-serif mb-2 text-lg">Tamil and other Indian lyrics</h3>
        <Choice
          label="Lyrics in Indian scripts"
          value={lyricScript}
          onChange={setLyricScript}
          options={[
            { value: 'both', label: 'தமிழ் + English letters' },
            { value: 'native', label: 'தமிழ்' },
            { value: 'latin', label: 'English letters' },
          ]}
        />
      </section>

      <section className="mt-7">
        <h3 className="font-serif text-lg">Where search looks</h3>
        <p className="text-sm text-ink-3">{quality === 'best'
            ? 'The top one wins when two have the same song, unless another has it in FLAC.'
            : 'The top one wins when two have the same song.'}</p>
        <ul className="mt-2 divide-y divide-line/60">
          {sources.map((s, i) => (
            <li key={s.id} className="flex items-center gap-1">
              <span className="-ml-2 flex">
                <IconButton
                  label={`Move ${SOURCE_INFO[s.id].name} up`}
                  size={36}
                  disabled={i === 0}
                  onClick={() => moveSource(s.id, -1)}
                >
                  <ArrowUp size={18} />
                </IconButton>
                <IconButton
                  label={`Move ${SOURCE_INFO[s.id].name} down`}
                  size={36}
                  disabled={i === sources.length - 1}
                  onClick={() => moveSource(s.id, 1)}
                >
                  <ArrowDown size={18} />
                </IconButton>
              </span>
              <span className="flex-1">
                <Toggle
                  label={SOURCE_INFO[s.id].name}
                  note={SOURCE_INFO[s.id].note}
                  checked={s.on}
                  onChange={() => toggleSource(s.id)}
                />
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-7">
        <h3 className="font-serif mb-3 text-lg">Room colour</h3>
        <Choice
          label="Room colour"
          value={light === 'song' ? 'song' : 'mine'}
          onChange={(v) => setLight(v === 'song' ? 'song' : 'Sage')}
          options={[
            { value: 'song', label: 'Suit the song' },
            { value: 'mine', label: 'Always one colour' },
          ]}
        />
        {light !== 'song' && (
          <div role="radiogroup" aria-label="Colour" className="mt-4 grid grid-cols-7 gap-2">
            {GROUNDS.map((l) => (
              <button
                key={l.name}
                type="button"
                role="radio"
                aria-checked={light === l.name}
                aria-label={l.name}
                title={l.name}
                onClick={() => setLight(l.name)}
                className={`h-14 rounded-plate transition ${light === l.name ? 'ring-3 ring-ink ring-offset-2 ring-offset-field' : 'ring-[1.5px] ring-ink'}`}
                style={{ background: groundColour(l, night) }}
              />
            ))}
          </div>
        )}
        {light !== 'song' && <p className="mt-2 text-sm text-ink-3">{light}</p>}
      </section>

      {onTour && (
        <Button kind="outline" className="mt-7 w-full" onClick={onTour}>
          Show me around again
        </Button>
      )}
    </Sheet>
  );
}
