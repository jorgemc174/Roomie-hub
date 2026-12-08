'use client';
import { ActionForm } from '@/components/action-form';
import { roomAction } from './actions';
import { roomMaxLength } from './room';

export function RoomForm({
  homeId,
  room,
  labels,
}: {
  homeId: string;
  room: string | null;
  labels: { field: string; placeholder: string; hint: string; save: string; saving: string };
}) {
  const hint = `room-hint-${homeId}`;
  return (
    <ActionForm action={roomAction} label={labels.save} pendingLabel={labels.saving} secondary>
      <input type="hidden" name="home" value={homeId} />
      <label>
        {labels.field}
        <input
          name="room"
          defaultValue={room ?? ''}
          maxLength={roomMaxLength}
          placeholder={labels.placeholder}
          autoComplete="off"
          aria-describedby={hint}
        />
        <small id={hint}>{labels.hint}</small>
      </label>
    </ActionForm>
  );
}
