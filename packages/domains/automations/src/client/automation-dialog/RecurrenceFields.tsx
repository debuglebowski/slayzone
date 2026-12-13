import {
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@slayzone/ui'
import { recurrenceUnits, type TriggerConfig } from '../../shared'

export const recurringTrigger: TriggerConfig = {
  type: 'recurring',
  params: { mode: 'calendar', every: 1, unit: 'week', weekday: 1, time: '09:00', skipOpen: true }
}

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function RecurrenceFields({
  params,
  onChange,
  createsTask
}: {
  params: TriggerConfig['params']
  onChange: (params: TriggerConfig['params']) => void
  createsTask?: boolean
}) {
  const values = { ...recurringTrigger.params, ...params }
  const calendar = values.mode !== 'completion'
  const change = (key: string, value: string | number | boolean) =>
    onChange({ ...values, [key]: value })
  return (
    <div className="space-y-3">
      <Select
        value={calendar ? 'calendar' : 'completion'}
        onValueChange={(value) => change('mode', value)}
      >
        <SelectTrigger aria-label="Repeat timing">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="calendar">On a schedule</SelectItem>
          <SelectItem value="completion">After task completion</SelectItem>
        </SelectContent>
      </Select>
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-xs">
          <span>Every</span>
          <Input
            className="w-16"
            type="number"
            min={1}
            max={52}
            value={String(values.every ?? '')}
            onChange={(event) =>
              change('every', event.target.value === '' ? '' : event.target.valueAsNumber)
            }
          />
        </label>
        <Select value={String(values.unit)} onValueChange={(value) => change('unit', value)}>
          <SelectTrigger aria-label="Interval">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {recurrenceUnits.map((unit) => (
              <SelectItem key={unit} value={unit}>
                {unit}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {calendar && values.unit === 'week' && (
          <Select
            value={String(values.weekday)}
            onValueChange={(value) => change('weekday', Number(value))}
          >
            <SelectTrigger aria-label="Weekday">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {weekdays.map((day, index) => (
                <SelectItem key={day} value={String(index)}>
                  {day}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {calendar && (
          <label className="space-y-1 text-xs">
            <span>Hub time</span>
            <Input
              type="time"
              value={String(values.time)}
              onChange={(event) => change('time', event.target.value)}
            />
          </label>
        )}
      </div>
      {calendar && createsTask && (
        <Label className="flex items-center gap-2 text-xs font-normal">
          <Checkbox
            checked={values.skipOpen !== false}
            onCheckedChange={(checked) => change('skipOpen', checked === true)}
          />
          Skip while the previous occurrence is open
        </Label>
      )}
    </div>
  )
}
