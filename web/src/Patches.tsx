import { PATCHES, type Patch } from './api'
import { PATCH_WORDS } from './words'

interface Props {
  legend: string
  on: Patch[]
  onToggle: (patch: Patch) => void
  wide?: boolean
}

export function Patches({ legend, on, onToggle, wide }: Props) {
  return (
    <fieldset className="patches" data-wide={wide || undefined}>
      <legend>{legend}</legend>
      {PATCHES.map((patch) => (
        <label key={patch}>
          <input
            type="checkbox"
            role="switch"
            checked={on.includes(patch)}
            onChange={() => onToggle(patch)}
          />
          <span>
            {PATCH_WORDS[patch].name}
            <small>{PATCH_WORDS[patch].does}</small>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
