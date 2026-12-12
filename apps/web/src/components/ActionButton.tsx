import { Button, type ButtonProps } from '@heroui/react';
import type { ActionAvailability } from '@lineage/engine';
import { useId } from 'react';
import { useGameLocale } from '../i18n';

export function ActionButton({ preview, ...props }: ButtonProps & { preview: ActionAvailability | undefined }) {
  const { t, entityName, skillName } = useGameLocale();
  const descriptionId = useId();
  let reason: string | undefined;
  if (preview && !preview.available) {
    if (preview.missingConditions?.length) {
      reason = preview.missingConditions.map(condition => {
        switch (condition.type) {
          case 'CHARACTER_LEVEL': return t('requiresLevel', { level: condition.minLevel });
          case 'JOB_LEVEL': return `${entityName(condition.jobId)} Lv.${condition.minLevel}`;
          case 'SKILL_LEVEL': return `${skillName(condition.skillId)} Lv.${condition.minLevel}`;
          case 'ITEM_OWNED': return t('missingItem', { name: entityName(condition.itemId), qty: condition.qty });
          case 'QUEST_COMPLETED': return t('missingQuest', { name: entityName(condition.questId) });
        }
      }).join(' · ');
    } else if (preview.requiredLevel) reason = t('requiresLevel', { level: preview.requiredLevel });
    else if (preview.missingSp) reason = t('missingSp', { amount: preview.missingSp });
    else if (preview.reason === 'OUT_OF_MATERIALS') reason = t('materialsNeeded');
    else if (preview.reason === 'CAPACITY_LIMIT') reason = t('capacityNeeded');
    else reason = t(preview.reason);
  }
  return (
    <div className="flex max-w-full flex-col items-end gap-1">
      <Button size="sm" {...props} isDisabled={!preview?.available} aria-describedby={reason ? descriptionId : undefined} />
      {reason && <span id={descriptionId} className="text-end text-xs text-muted">{reason}</span>}
    </div>
  );
}
