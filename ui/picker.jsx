import { popupPadding } from './window-insets'
import React from 'react'
import { Select } from '@base-ui/react/select'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { Check, ChevronDown } from 'lucide-react'
import './picker.css'

// Options are [value, label, optional detail]. Values follow form conventions (strings).
export function Picker({
  label,
  value,
  options,
  onChange,
  className = '',
  multiple = false,
  disabled,
  required,
  wide = false,
  observeItem,
  container,
  placeholder = '请选择',
}) {
  const items = options.map(([id, title, detail]) => ({ value: String(id), label: title, detail }))
  const current = multiple ? value : String(value ?? '')
  const selected = items.filter((x) => (multiple ? current.includes(x.value) : x.value === current))
  const summary =
    selected.length > 1 ? '已选 ' + selected.length + ' 项' : selected[0]?.label || placeholder
  return (
    <Select.Root
      items={items}
      multiple={multiple}
      value={current}
      onValueChange={onChange}
      disabled={disabled || !items.length}
      required={required}
      modal={false}
    >
      <Select.Trigger
        type="button"
        className={'picker ' + className}
        aria-label={label}
        title={selected.map((x) => x.label).join('、') || placeholder}
        data-value={multiple ? current.join(',') : current}
      >
        <span>{summary}</span>
        <ChevronDown aria-hidden="true" />
      </Select.Trigger>
      <Select.Portal container={container}>
        <Select.Positioner
          className="picker-layer"
          sideOffset={5}
          align="start"
          alignItemWithTrigger={false}
          collisionPadding={popupPadding()}
        >
          <Select.Popup className={'picker-popup' + (wide ? ' wide' : '') + (multiple ? ' multi' : '')}>
            <Select.List className="picker-list">
              {items.map((x) => (
                <Select.Item
                  ref={observeItem}
                  className="picker-item"
                  key={x.value}
                  value={x.value}
                  data-value={x.value}
                >
                  <span className="picker-mark">
                    <Select.ItemIndicator>
                      <Check />
                    </Select.ItemIndicator>
                  </span>
                  <span className="picker-caption">
                    <Select.ItemText className="picker-label">{x.label}</Select.ItemText>
                    {x.detail && <small>{x.detail}</small>}
                  </span>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}

export function ModelInput({ models, value, onChange, ...props }) {
  return (
    <Autocomplete.Root
      items={models.map((m) => m.name)}
      value={value}
      onValueChange={onChange}
      openOnInputClick
    >
      <Autocomplete.Input aria-label="模型 ID" {...props} />
      <Autocomplete.Portal>
        <Autocomplete.Positioner className="picker-layer" sideOffset={5} collisionPadding={popupPadding()}>
          <Autocomplete.Popup className="picker-popup">
            <Autocomplete.List className="picker-list">
              {(name) => (
                <Autocomplete.Item className="picker-item" key={name} value={name}>
                  {name}
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
            <Autocomplete.Empty className="picker-empty">可以直接输入模型 ID</Autocomplete.Empty>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  )
}
