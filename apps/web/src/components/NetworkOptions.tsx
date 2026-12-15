import type { ReactNode } from 'react';
import type { Asset, OptionField } from '../api';
import { t, type Key } from '../i18n';
import { NETWORK_LABEL } from '../lib/format';
import '../styles/publications.css';

export type OptionValues = Record<string, string | boolean>;

/** The "not set" entry of an optional choice: a select's value cannot be empty, so it stands for ''. */
const UNSET = '__unset';

/** The network's two-letter mark lives in ui.tsx now; re-exported so the imports from here keep working. */
import { NetMark, Select } from './ui';
export { NetMark };

/**
 * The fields that apply right now: for the kind of post chosen, and (for a dependent field) while the checkbox it hangs from is
 * showing and ticked. A field under a hidden checkbox is hidden too, whatever that checkbox still holds.
 */
export function visibleFields(fields: OptionField[] | undefined, placement: string | null | undefined, values: OptionValues): OptionField[] {
  const all = fields ?? [];
  const byKey = new Map(all.map((f) => [f.key, f]));
  const shows = (f: OptionField, seen = new Set<string>()): boolean => {
    if (f.placements && placement && !f.placements.includes(placement)) return false;
    // Hidden while another checkbox that is showing is ticked (one notice replaced by another).
    if (f.hideWhen) {
      const other = byKey.get(f.hideWhen);
      if (other && !seen.has(f.key) && values[f.hideWhen] === true && shows(other, new Set(seen).add(f.key))) return false;
    }
    if (!f.showWhen) return true;
    const parent = byKey.get(f.showWhen);
    // A dependency on something that does not exist, or a loop, never shows: better hidden than half-working.
    if (!parent || seen.has(f.key)) return false;
    return values[f.showWhen] === true && shows(parent, new Set(seen).add(f.key));
  };
  return all.filter((f) => shows(f));
}

/** What each field holds before anyone touches it. A required field without a default stays empty: nothing is chosen for the person. */
export function defaultValues(fields: OptionField[] | undefined): OptionValues {
  const out: OptionValues = {};
  for (const f of fields ?? []) {
    if (f.type === 'info' || f.type === 'preview') continue;
    if (f.type === 'checkbox') out[f.key] = f.default === true && !f.disabled;
    else out[f.key] = typeof f.default === 'string' ? f.default : '';
  }
  return out;
}

/** What is sent to the API: only the fields that are showing, and no empty text, so a hidden tick can never count. */
export function sendableOptions(fields: OptionField[] | undefined, placement: string | null | undefined, values: OptionValues): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const f of visibleFields(fields, placement, values)) {
    if (f.type === 'info' || f.type === 'preview') continue;
    const v = values[f.key];
    // Something the network switched off is never sent as allowed, whatever the box held.
    if (f.type === 'checkbox') out[f.key] = v === true && !f.disabled;
    else if (typeof v === 'string' && v.trim() !== '') out[f.key] = v.trim();
  }
  return out;
}

// ───────────────────────────── grouping ─────────────────────────────

/**
 * The settings are shown in a few groups, so a long list (TikTok's) reads as questions: who sees it, what is allowed, whether it
 * is commercial, the agreement. A field the web does not know lands in "details"; lines to read go last, except the one that says
 * who the post goes out as, which heads the box.
 */
type Group = 'identity' | 'audience' | 'details' | 'interactions' | 'commercial' | 'consent' | 'notes';
const ORDER: Group[] = ['identity', 'audience', 'details', 'interactions', 'commercial', 'consent', 'notes'];
const GROUP_OF: Record<string, Group> = {
  privacy: 'audience', madeForKids: 'audience',
  allowComment: 'interactions', allowDuet: 'interactions', allowStitch: 'interactions',
  commercial: 'commercial', yourBrand: 'commercial', brandedContent: 'commercial', labelPromotional: 'commercial', labelPaid: 'commercial',
  consent: 'consent', consentBranded: 'consent',
};

function groupOf(f: OptionField, byKey: Map<string, OptionField>, seen = new Set<string>()): Group {
  if (f.type === 'preview') return 'identity';
  // A line to read goes last, unless it belongs to a group (TikTok's label for a promotion, under the boxes that choose it).
  if (f.type === 'info') return f.key === 'creator' ? 'identity' : (GROUP_OF[f.key] ?? 'notes');
  if (GROUP_OF[f.key]) return GROUP_OF[f.key]!;
  if (f.notice) return 'consent';
  // A field that hangs from another goes where that one is.
  const parent = f.showWhen ? byKey.get(f.showWhen) : undefined;
  if (parent && !seen.has(f.key)) return groupOf(parent, byKey, new Set(seen).add(f.key));
  return 'details';
}

/**
 * A required choice with a handful of answers is shown as buttons: every answer in sight, and none of them picked in advance. Unless
 * the network asks for a dropdown (TikTok's privacy), which starts empty all the same.
 */
const asChoices = (f: OptionField) => f.type === 'select' && !!f.required && !f.dropdown && (f.choices?.length ?? 0) > 0 && (f.choices?.length ?? 0) <= 5;

/** Whether a choice cannot be picked right now: never for now, or while the checkbox it depends on is ticked. */
const choiceOff = (c: NonNullable<OptionField['choices']>[number], values: OptionValues) => !!c.disabled || (!!c.disabledWhen && values[c.disabledWhen] === true);

/** The network's words with the ones it links to its own pages made into links, in a new tab. The words themselves are not changed. */
function Linked({ text, links }: { text: string; links?: OptionField['links'] }) {
  const parts: ReactNode[] = [];
  let rest = text;
  let n = 0;
  for (;;) {
    const hits = (links ?? []).map((l) => ({ l, at: rest.indexOf(l.text) })).filter((h) => h.at >= 0).sort((a, b) => a.at - b.at);
    const first = hits[0];
    if (!first) break;
    if (first.at > 0) parts.push(rest.slice(0, first.at));
    parts.push(<a key={n++} href={first.l.url} target="_blank" rel="noopener noreferrer">{first.l.text}</a>);
    rest = rest.slice(first.at + first.l.text.length);
  }
  if (rest) parts.push(rest);
  return <>{parts}</>;
}

/**
 * What will be posted, as the post will carry it: the video, or the pictures in their order. TikTok asks to show it on the page where
 * the post is written. Without the files (a publication being edited), nothing is shown.
 */
function PostPreview({ label, media, placement }: { label: string; media?: Asset[]; placement: string | null | undefined }) {
  const main = (media ?? []).filter((a) => a.kind === 'video' || a.kind === 'image').sort((a, b) => a.position - b.position);
  const video = placement === 'photo' ? undefined : main.find((a) => a.kind === 'video');
  const images = main.filter((a) => a.kind === 'image');
  if (!video && images.length === 0) return null;
  const cover = (media ?? []).find((a) => a.kind === 'cover');
  return (
    <figure className="pb-post-preview" data-testid="opt-preview">
      <figcaption className="field-label">{label}</figcaption>
      {video ? (
        <video src={video.url} poster={cover?.url} controls muted playsInline preload="metadata" />
      ) : (
        <div className="pb-post-preview-strip">
          {images.map((a) => <img key={a.id} src={a.url} alt="" loading="lazy" />)}
        </div>
      )}
    </figure>
  );
}

/** How deep a field hangs from other checkboxes, to indent it under the one that reveals it. */
function depthOf(f: OptionField, byKey: Map<string, OptionField>, seen = new Set<string>()): number {
  if (!f.showWhen || seen.has(f.key)) return 0;
  const parent = byKey.get(f.showWhen);
  return parent ? 1 + depthOf(parent, byKey, new Set(seen).add(f.key)) : 0;
}

/** The settings a network asks for (who can see a TikTok post, a Pinterest board link…), drawn from what its connector declares. */
export function NetworkOptions({ network, fields, placement, values, onChange, media }: {
  network: string;
  fields: OptionField[] | undefined;
  placement: string | null | undefined;
  values: OptionValues;
  onChange: (key: string, value: string | boolean) => void;
  /** The version's files, for a preview of what will be posted where the network asks for one. */
  media?: Asset[];
}) {
  const shown = visibleFields(fields, placement, values);
  if (shown.length === 0) return null;
  const byKey = new Map((fields ?? []).map((f) => [f.key, f]));
  const groups = new Map<Group, OptionField[]>();
  for (const f of shown) {
    const g = groupOf(f, byKey);
    groups.set(g, [...(groups.get(g) ?? []), f]);
  }
  const titled = ORDER.filter((g) => g !== 'identity' && g !== 'notes' && groups.has(g));
  const name = NETWORK_LABEL[network] ?? network;

  const field = (f: OptionField) => {
    const id = `opt-${f.key}`;
    // Indented under the checkbox that reveals it, when both sit in the same group (an agreement that replaces another does not).
    const parent = f.showWhen ? byKey.get(f.showWhen) : undefined;
    const depth = parent && groupOf(parent, byKey) === groupOf(f, byKey) ? depthOf(f, byKey) : 0;
    const indent = depth > 0 ? { marginLeft: `${depth * 1.6}rem` } : undefined;
    if (f.type === 'checkbox' && f.notice) {
      // The network's own words, as they are: nothing here is rephrased or translated by the web.
      return (
        <div key={f.key} className="pb-consent" style={indent}>
          <p className="pb-consent-text"><Linked text={f.notice} links={f.links} /></p>
          <label className="check">
            <input id={id} type="checkbox" required={f.required} disabled={f.disabled} checked={values[f.key] === true && !f.disabled} onChange={(e) => onChange(f.key, e.target.checked)} />
            <span>
              {f.label}
              {f.required && <span className="pb-req"> · {t('publications.opt.required')}</span>}
            </span>
          </label>
        </div>
      );
    }
    if (f.type === 'info') {
      // A line to read inside a group: the label TikTok will put on a promotion, under the boxes that choose it.
      return <p key={f.key} className="pb-opt-line" style={indent} data-testid={`opt-${f.key}`}>{f.label}</p>;
    }
    if (f.type === 'checkbox') {
      return (
        <label key={f.key} className="check pb-check" data-off={f.disabled || undefined} data-nested={depth > 0 || undefined} style={indent}>
          <input id={id} type="checkbox" disabled={f.disabled} checked={values[f.key] === true && !f.disabled} onChange={(e) => onChange(f.key, e.target.checked)} />
          <span>
            <span className="pb-check-label">{f.label}</span>
            {f.disabled && <span className="pb-off">{t('publications.opt.off')}</span>}
            {f.help && <span className="muted small pb-help">{f.help}</span>}
          </span>
        </label>
      );
    }
    if (asChoices(f)) {
      const value = String(values[f.key] ?? '');
      return (
        <fieldset key={f.key} className="pb-choice-set" style={indent}>
          <legend className="field-label">
            {f.label}
            <span className="pb-req"> · {t('publications.opt.required')}</span>
          </legend>
          <div className="pb-choices">
            {f.choices!.map((c) => {
              const off = choiceOff(c, values);
              return (
                <label key={c.value} className="pb-choice" data-on={value === c.value || undefined} data-off={off || undefined} title={off ? c.why : undefined}>
                  <input type="radio" className="sr-only" name={id} value={c.value} required disabled={off} checked={value === c.value} onChange={() => onChange(f.key, c.value)} />
                  <span>{c.label}</span>
                </label>
              );
            })}
          </div>
          {!value && <span className="pb-pick">{t('publications.opt.pick')}</span>}
          {f.help && <span className="muted small">{f.help}</span>}
        </fieldset>
      );
    }
    return (
      <label key={f.key} className="field" style={indent}>
        <span className="field-label">
          {f.label}
          {f.required ? <span className="pb-req"> · {t('publications.opt.required')}</span> : <span className="pb-opt"> {t('publications.optional')}</span>}
        </span>
        {f.type === 'select' ? (
          // A required choice starts empty on purpose: the network asks that nobody picks it for the person. An optional
          // one can be set back to nothing, which the list offers as its first entry.
          <Select
            id={id}
            label={f.label}
            required={f.required}
            placeholder={f.required ? t('publications.opt.choose') : t('publications.opt.notSet')}
            value={values[f.key] ? String(values[f.key]) : f.required ? undefined : UNSET}
            onChange={(v) => onChange(f.key, v === UNSET ? '' : v)}
            options={[
              ...(f.required ? [] : [{ value: UNSET, label: t('publications.opt.notSet') }]),
              ...(f.choices ?? []).map((c) => {
                const off = choiceOff(c, values);
                // While it cannot be picked, it says why, in the list itself (a disabled entry takes no pointer, so no tooltip).
                return { value: c.value, label: c.label, hint: off ? c.why : undefined, disabled: off };
              }),
            ]}
          />
        ) : (
          <input
            id={id}
            type={f.type === 'url' ? 'url' : 'text'}
            maxLength={f.maxLength}
            required={f.required}
            value={String(values[f.key] ?? '')}
            onChange={(e) => onChange(f.key, e.target.value)}
            placeholder={f.type === 'url' ? t('publications.mark.placeholder') : ''}
          />
        )}
        {f.help && <span className="muted small">{f.help}</span>}
      </label>
    );
  };

  return (
    <fieldset className="pb-opts" data-testid={`options-${network}`}>
      <legend className="pb-opts-legend">
        <NetMark network={network} />
        {t('publications.opt.title', { network: name })}
      </legend>
      {groups.get('identity')?.map((f) =>
        f.type === 'preview'
          ? <PostPreview key={f.key} label={f.label} media={media} placement={placement} />
          : <p key={f.key} className="pb-identity" data-testid={`opt-${f.key}`}>{f.label}</p>)}
      {titled.map((g) => (
        <div key={g} className="pb-opt-group" data-group={g}>
          {titled.length > 1 && <h4 className="pb-opt-title">{t(`publications.opt.group.${g}` as Key)}</h4>}
          <div className="pb-opt-fields">{groups.get(g)!.map(field)}</div>
        </div>
      ))}
      {groups.has('notes') && (
        <ul className="pb-notes">
          {groups.get('notes')!.map((f) => <li key={f.key} data-testid={`opt-${f.key}`}>{f.label}</li>)}
        </ul>
      )}
    </fieldset>
  );
}
