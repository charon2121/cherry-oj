import { Label, Radio, RadioGroup } from '@heroui/react';
import { Check } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import type { AgentBot } from '@/generated/api';
import { agentAvatarValues } from '@/generated/states';

import { AvatarUpload } from './avatar-crop-dialog';
import { botAvatars } from './avatar-portraits';
import { BotMark } from './bot-mark';

type ChoiceProps = {
  value: AgentBot['avatar'] | 'local' | 'current';
  label: string;
  children: ReactNode;
};

function Choice({ value, label, children }: ChoiceProps) {
  const photo = value === 'local' || value === 'current';
  return (
    <Radio value={value}>
      <Radio.Content className="outline-focus rounded-full p-0.5 outline-offset-2 data-[focus-visible]:outline-2 motion-safe:transition-transform motion-safe:data-[hovered]:scale-105 motion-safe:data-[pressed]:scale-95">
        {({ isSelected }) => (
          <>
            <span className="relative flex">
              {children}
              {isSelected && (
                <span
                  aria-hidden
                  className="bg-accent text-accent-foreground ring-overlay absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full ring-2"
                >
                  <Check className="size-3" strokeWidth={3} />
                </span>
              )}
            </span>
            <Label className={photo ? 'pr-2' : 'sr-only'}>{label}</Label>
          </>
        )}
      </Radio.Content>
    </Radio>
  );
}

type ChoiceValue = {
  avatar: AgentBot['avatar'];
  photo: string | Blob | null;
};

type AvatarPickerProps = {
  value: ChoiceValue;
  initial: AgentBot | undefined;
  disabled: boolean;
  choose: (selection: ChoiceValue) => void;
};

export function AvatarPicker({ value, initial, disabled, choose }: AvatarPickerProps) {
  const [crop, setCrop] = useState<Blob>();
  const currentId = initial?.avatarFileId;
  const selected = value.photo instanceof Blob ? 'local' : value.photo ? 'current' : value.avatar;
  return (
    <div className="@container grid gap-2">
      <div className="flex items-center justify-between">
        <Label id="bot-avatar-label">头像</Label>
        <AvatarUpload
          disabled={disabled}
          onCrop={(photo) => {
            setCrop(photo);
            choose({ avatar: value.avatar, photo });
          }}
        />
      </div>
      <RadioGroup
        aria-labelledby="bot-avatar-label"
        orientation="horizontal"
        className="grid grid-cols-4 justify-items-center gap-x-1 gap-y-2 py-1 @md:grid-cols-8"
        isDisabled={disabled}
        value={selected}
        onChange={(key) => {
          if (key === 'local' && crop) return choose({ avatar: value.avatar, photo: crop });
          if (key === 'current' && initial && currentId)
            return choose({ avatar: initial.avatar, photo: currentId });
          const avatar = agentAvatarValues.find((item) => item === key);
          if (avatar) choose({ avatar, photo: null });
        }}
      >
        {(crop || currentId) && (
          <div className="col-span-full flex w-full flex-wrap gap-3">
            {crop && (
              <Choice value="local" label="新头像">
                <BotMark avatar={value.avatar} preview={crop} />
              </Choice>
            )}
            {currentId && initial && (
              <Choice value="current" label="原头像">
                <BotMark avatar={initial.avatar} avatarFileId={currentId} />
              </Choice>
            )}
          </div>
        )}
        {agentAvatarValues.map((id) => (
          <Choice key={id} value={id} label={botAvatars[id].label}>
            <BotMark avatar={id} />
          </Choice>
        ))}
      </RadioGroup>
    </div>
  );
}
