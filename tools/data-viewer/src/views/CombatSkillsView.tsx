import { SearchOutlined } from '@ant-design/icons';
import {
  Button,
  Checkbox,
  Descriptions,
  Divider,
  Empty,
  Input,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { DetailHeader, EntityLink, JsonPanel } from '../components/Common';
import {
  DAMAGE_TYPE_LABELS,
  formatCooldown,
  formatModifierText,
  formatNumber,
  formatPct,
  formatStatusInlineSummary,
  getEntityText,
  getInheritedJobSkills,
  isPositiveModifier,
  SKILL_FEATURE_TAGS,
  SKILL_KIND_META,
  STAT_LABELS,
  WEAPON_LABELS,
} from '../data/formatters';
import type {
  CombatSkillData,
  CombatSkillEffect,
  CombatSkillKind,
  CombatSkillLevel,
  DataIndex,
  PackData,
  SkillFeatureTagKey,
  SkillLearnerRecord,
} from '../types';

const { Text } = Typography;

interface CombatSkillsViewProps {
  pack: PackData;
  index: DataIndex;
  selectedId: string | null;
  activeFeatureTags: SkillFeatureTagKey[];
  detailMode: 'readable' | 'json';
  onActiveFeatureTagsChange: (tags: SkillFeatureTagKey[]) => void;
  onSelect: (id: string) => void;
  onJumpEntity: (id: string) => void;
  onDetailModeChange: (mode: 'readable' | 'json') => void;
}

function SkillEffectLine({
  effect,
  index,
  onJump,
}: {
  effect: CombatSkillEffect;
  index: DataIndex;
  onJump: (id: string) => void;
}) {
  if (effect.type === 'DEAL_DAMAGE') {
    const dmgLabel = DAMAGE_TYPE_LABELS[effect.damageType];
    const statLabel = STAT_LABELS[effect.scalingStat] ?? effect.scalingStat;
    const extras: string[] = [];
    if (effect.canCrit === false) extras.push('不可暴击');
    if (effect.ignoreShield) extras.push('无视盾防');
    return (
      <div className="effect-row">
        <Tag color={effect.damageType === 'magic' ? 'blue' : 'orange'}>{dmgLabel}伤害</Tag>
        <span>
          威力 <Text strong className="num">{formatNumber(effect.power ?? 0)}</Text> + {statLabel} ×{' '}
          <Text strong className="num">{formatNumber(effect.ratio ?? 1)}</Text>
        </span>
        {extras.length > 0 ? <Text type="secondary">（{extras.join('、')}）</Text> : null}
      </div>
    );
  }
  if (effect.type === 'HEAL_SELF') {
    const parts: string[] = [];
    if (effect.ratioOfDamage !== undefined) {
      parts.push(`实际伤害的 ${formatPct(effect.ratioOfDamage, false)} 转化为生命`);
    }
    if (effect.flat !== undefined) parts.push(`固定回复 ${formatNumber(effect.flat)} HP`);
    if (effect.mAtkRatio !== undefined) parts.push(`魔攻 × ${formatNumber(effect.mAtkRatio)}`);
    if (effect.maxHpPct !== undefined) parts.push(`最大生命 ${formatPct(effect.maxHpPct, false)}`);
    return (
      <div className="effect-row">
        <Tag color="green">{effect.ratioOfDamage !== undefined ? '技能吸血' : '自我治疗'}</Tag>
        <span className="num">{parts.join(' + ')}</span>
      </div>
    );
  }
  if (effect.type === 'RESTORE_MP') {
    return (
      <div className="effect-row">
        <Tag color="cyan">恢复法力</Tag>
        <span>
          回复 <Text strong className="num val-pos">{formatNumber(effect.flat)} MP</Text>
        </span>
      </div>
    );
  }
  if (effect.type === 'APPLY_STATUS') {
    const summary = formatStatusInlineSummary(index, effect.statusId);
    return (
      <div className="effect-row">
        <Tag color={effect.target === 'self' ? 'green' : 'red'}>
          施加→{effect.target === 'self' ? '自身' : '敌人'}
        </Tag>
        <EntityLink id={effect.statusId} index={index} onJump={onJump} />
        <span className="num">
          持续 <Text strong>{formatCooldown(effect.durationMs)}</Text>
          {effect.chance < 1 ? ` · 几率 ${formatPct(effect.chance, false)}` : ''}
        </span>
        {summary ? (
          <Text type="secondary" style={{ fontSize: 12 }}>
            [{summary}]
          </Text>
        ) : null}
      </div>
    );
  }
  const groups =
    effect.stackGroups && effect.stackGroups.length > 0
      ? `定向组：${effect.stackGroups.join(', ')}`
      : '任意可净化减益';
  return (
    <div className="effect-row">
      <Tag color="cyan">净化</Tag>
      <span>
        最多 <Text strong className="num">{effect.maxCount ?? 1}</Text> 个（{groups}）
      </span>
    </div>
  );
}

export function CombatSkillsView({
  pack,
  index,
  selectedId,
  activeFeatureTags,
  detailMode,
  onActiveFeatureTagsChange,
  onSelect,
  onJumpEntity,
  onDetailModeChange,
}: CombatSkillsViewProps) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | CombatSkillKind>('all');
  const [jobId, setJobId] = useState<string>('all');
  const [includeInheritedJob, setIncludeInheritedJob] = useState(true);

  const jobSelectOptions = useMemo(() => {
    const groups = pack.races.map((race) => ({
      label: getEntityText(index.locale, race.id).name,
      options: (index.jobsByRace.get(race.id) ?? [])
        .slice()
        .sort((a, b) => a.tier - b.tier || a.id.localeCompare(b.id))
        .map((j) => ({
          label: `[${j.tier}转] ${getEntityText(index.locale, j.id).name}`,
          value: j.id,
        })),
    }));
    return [{ label: '全部职业', value: 'all' }, ...groups];
  }, [pack.races, index]);

  const filteredSkills = useMemo(() => {
    const q = query.trim().toLowerCase();
    let allowedByJob: Set<string> | null = null;
    if (jobId !== 'all') {
      allowedByJob = new Set<string>();
      if (includeInheritedJob) {
        for (const row of getInheritedJobSkills(index, jobId)) {
          allowedByJob.add(row.skillId);
        }
      } else {
        const j = index.jobMap.get(jobId);
        for (const row of j?.learnableSkills ?? []) {
          allowedByJob.add(row.skillId);
        }
      }
    }

    return pack.combatSkills.filter((skill) => {
      if (kind !== 'all' && skill.kind !== kind) return false;
      if (allowedByJob && !allowedByJob.has(skill.id)) return false;
      if (activeFeatureTags.length > 0) {
        const stags = index.skillFeatures.get(skill.id);
        for (const req of activeFeatureTags) {
          if (!stags?.has(req)) return false;
        }
      }
      if (q) {
        const text = getEntityText(index.locale, skill.id);
        if (
          !text.name.toLowerCase().includes(q) &&
          !skill.id.toLowerCase().includes(q) &&
          !text.desc.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [pack.combatSkills, index, query, kind, jobId, includeInheritedJob, activeFeatureTags]);

  const selectedSkill: CombatSkillData | null = useMemo(() => {
    const found = selectedId ? index.skillMap.get(selectedId) : undefined;
    if (found && (filteredSkills.length === 0 || filteredSkills.some((s) => s.id === found.id))) {
      return found;
    }
    return filteredSkills[0] ?? pack.combatSkills[0] ?? null;
  }, [selectedId, index.skillMap, filteredSkills, pack.combatSkills]);

  const hasFilters =
    kind !== 'all' || jobId !== 'all' || activeFeatureTags.length > 0 || query.trim() !== '';

  const resetFilters = (): void => {
    setKind('all');
    setJobId('all');
    onActiveFeatureTagsChange([]);
    setQuery('');
  };

  const toggleFeatureTag = (tag: SkillFeatureTagKey, checked: boolean): void => {
    if (checked) {
      onActiveFeatureTagsChange([...activeFeatureTags, tag]);
    } else {
      onActiveFeatureTagsChange(activeFeatureTags.filter((t) => t !== tag));
    }
  };

  const learners = useMemo(() => {
    if (!selectedSkill) return [];
    return (index.skillLearners.get(selectedSkill.id) ?? [])
      .slice()
      .sort(
        (a, b) =>
          a.job.raceId.localeCompare(b.job.raceId) ||
          a.job.tier - b.job.tier ||
          a.job.id.localeCompare(b.job.id),
      );
  }, [selectedSkill, index.skillLearners]);

  const isPassive = selectedSkill?.kind === 'passive';
  const isToggle = selectedSkill?.kind === 'toggle';
  const hasHpCost = selectedSkill?.levels.some((l) => (l.hpCost ?? 0) > 0) ?? false;

  const levelColumns: ColumnsType<CombatSkillLevel> = isPassive
    ? [
        {
          title: '等级',
          dataIndex: 'level',
          width: 74,
          align: 'right',
          render: (lv: number) => <Text strong className="num">Lv.{lv}</Text>,
        },
        {
          title: '被动属性修饰符',
          key: 'mods',
          render: (_, lvl) => (
            <Space direction="vertical" size={2}>
              {(lvl.passiveModifiers ?? []).map((m, i) => (
                <Text key={i} className={isPositiveModifier(m) ? 'val-pos' : 'val-neg'}>
                  {formatModifierText(m)}
                </Text>
              ))}
            </Space>
          ),
        },
      ]
    : [
        {
          title: '等级',
          dataIndex: 'level',
          width: 68,
          align: 'right',
          render: (lv: number) => <Text strong className="num">Lv.{lv}</Text>,
        },
        {
          title: '蓝耗',
          dataIndex: 'mpCost',
          width: 68,
          align: 'right',
          render: (v?: number) =>
            v ? <Tag color="blue" className="num">{v}</Tag> : <Text type="secondary" className="num">0</Text>,
        },
        ...(hasHpCost
          ? [
              {
                title: '血耗',
                dataIndex: 'hpCost',
                width: 68,
                align: 'right' as const,
                render: (v?: number) =>
                  v ? <Tag color="red" className="num">{v}</Tag> : <Text type="secondary" className="num">0</Text>,
              },
            ]
          : []),
        {
          title: '读条',
          dataIndex: 'castTimeMs',
          width: 78,
          align: 'right',
          render: (v?: number) =>
            v ? <span className="num">{formatCooldown(v)}</span> : <Text type="secondary">瞬发</Text>,
        },
        {
          title: '冷却',
          dataIndex: 'cooldownMs',
          width: 78,
          align: 'right',
          render: (v?: number) =>
            v ? <span className="num">{formatCooldown(v)}</span> : <Text type="secondary">-</Text>,
        },
        {
          title: isToggle ? '开启状态与持续效果' : '技能效果',
          key: 'effects',
          render: (_, lvl) => {
            if (isToggle && lvl.toggleStatusId) {
              const summary = formatStatusInlineSummary(index, lvl.toggleStatusId);
              return (
                <div className="effect-row">
                  <EntityLink id={lvl.toggleStatusId} index={index} onJump={onJumpEntity} />
                  {summary ? (
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      [{summary}]
                    </Text>
                  ) : null}
                </div>
              );
            }
            return (
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                {(lvl.effects ?? []).map((eff, i) => (
                  <SkillEffectLine key={i} effect={eff} index={index} onJump={onJumpEntity} />
                ))}
              </Space>
            );
          },
        },
      ];

  const learnerColumns: ColumnsType<SkillLearnerRecord> = [
    {
      title: '职业',
      key: 'job',
      render: (_, rec) => (
        <Space size={4}>
          <EntityLink id={rec.job.id} index={index} onJump={onJumpEntity} />
          <Tag>{rec.job.tier}转</Tag>
        </Space>
      ),
    },
    {
      title: '种族',
      key: 'race',
      width: 110,
      render: (_, rec) => <EntityLink id={rec.job.raceId} index={index} onJump={onJumpEntity} />,
    },
    {
      title: '可学技能等级',
      key: 'range',
      align: 'right',
      render: (_, rec) => {
        const minLv = rec.entries[0]?.skillLevel ?? 1;
        const maxLv = rec.entries[rec.entries.length - 1]?.skillLevel ?? minLv;
        return (
          <span className="num">
            <Text strong>{minLv === maxLv ? `Lv.${minLv}` : `Lv.${minLv}–${maxLv}`}</Text>{' '}
            <Text type="secondary">({rec.entries.length}档)</Text>
          </span>
        );
      },
    },
    {
      title: '角色等级门槛',
      key: 'req',
      align: 'right',
      render: (_, rec) => {
        const minReq = Math.min(...rec.entries.map((e) => e.requiredLevel));
        const maxReq = Math.max(...rec.entries.map((e) => e.requiredLevel));
        return (
          <span className="num">
            {minReq === maxReq ? `Lv.${minReq}` : `Lv.${minReq}–${maxReq}`}
          </span>
        );
      },
    },
    {
      title: '累计 SP',
      key: 'sp',
      align: 'right',
      render: (_, rec) => (
        <span className="num">
          {formatNumber(rec.entries.reduce((sum, e) => sum + e.spCost, 0))}
        </span>
      ),
    },
    {
      title: '习得',
      key: 'auto',
      width: 96,
      render: (_, rec) =>
        rec.entries.some((e) => e.autoLearn) ? (
          <Tag color="green">含自动</Tag>
        ) : (
          <Text type="secondary">手动</Text>
        ),
    },
  ];

  const selectedTags = selectedSkill ? index.skillFeatures.get(selectedSkill.id) : undefined;

  return (
    <div className="split-pane">
      <div className="split-left">
        <div className="pane-toolbar">
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined />}
            placeholder="搜索技能中文名 / ID / 描述…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Segmented
            block
            size="small"
            value={kind}
            onChange={(val) => setKind(val as 'all' | CombatSkillKind)}
            options={[
              { label: '全部', value: 'all' },
              { label: '被动', value: 'passive' },
              { label: '主动', value: 'active' },
              { label: '增益', value: 'buff' },
              { label: '开关', value: 'toggle' },
            ]}
          />
          <div className="inline-filter-row">
            <Select
              size="small"
              showSearch
              optionFilterProp="label"
              style={{ flex: 1, minWidth: 0 }}
              value={jobId}
              onChange={setJobId}
              options={jobSelectOptions}
            />
            {jobId !== 'all' ? (
              <Checkbox
                checked={includeInheritedJob}
                onChange={(e) => setIncludeInheritedJob(e.target.checked)}
              >
                <span style={{ fontSize: 12 }}>含继承</span>
              </Checkbox>
            ) : null}
          </div>
          <Space size={[4, 4]} wrap>
            {SKILL_FEATURE_TAGS.map((tag) => (
              <Tag.CheckableTag
                key={tag.key}
                checked={activeFeatureTags.includes(tag.key)}
                onChange={(checked) => toggleFeatureTag(tag.key, checked)}
                className="filter-checkable-tag"
              >
                {tag.label}
              </Tag.CheckableTag>
            ))}
          </Space>
          <div className="filter-count-bar">
            <Text type="secondary" style={{ fontSize: 12 }}>
              匹配 <Text strong className="num">{filteredSkills.length}</Text> / {pack.combatSkills.length}
            </Text>
            {hasFilters ? (
              <Button type="link" size="small" style={{ padding: 0, height: 'auto' }} onClick={resetFilters}>
                重置筛选
              </Button>
            ) : null}
          </div>
        </div>

        <div className="pane-list-scroll">
          {filteredSkills.length > 0 ? (
            <div className="flat-list">
              {filteredSkills.map((skill) => {
                const km = SKILL_KIND_META[skill.kind];
                const isSelected = selectedSkill?.id === skill.id;
                const ftags = index.skillFeatures.get(skill.id);
                return (
                  <button
                    key={skill.id}
                    type="button"
                    className={`flat-list-item${isSelected ? ' is-selected' : ''}`}
                    onClick={() => onSelect(skill.id)}
                  >
                    <div className="flat-list-item-top">
                      <span className="flat-list-item-name">
                        {getEntityText(index.locale, skill.id).name}
                      </span>
                      <Space size={4}>
                        <Tag color={km.color} style={{ margin: 0 }}>{km.label}</Tag>
                        <Text type="secondary" className="num" style={{ fontSize: 11 }}>
                          Lv.1–{skill.levels.length}
                        </Text>
                      </Space>
                    </div>
                    <div className="flat-list-item-id">{skill.id}</div>
                    {ftags && ftags.size > 0 ? (
                      <div className="flat-list-item-tags">
                        {SKILL_FEATURE_TAGS.filter((t) => ftags.has(t.key)).map((t) => (
                          <Tag key={t.key} style={{ margin: 0, fontSize: 11 }}>
                            {t.label}
                          </Tag>
                        ))}
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无匹配战斗技能" />
          )}
        </div>
      </div>

      <div className="split-right">
        {selectedSkill ? (
          <>
            <DetailHeader
              title={getEntityText(index.locale, selectedSkill.id).name}
              id={selectedSkill.id}
              desc={getEntityText(index.locale, selectedSkill.id).desc}
              detailMode={detailMode}
              onDetailModeChange={onDetailModeChange}
              tags={
                <>
                  <Tag color={SKILL_KIND_META[selectedSkill.kind].color}>
                    {SKILL_KIND_META[selectedSkill.kind].label} ({selectedSkill.kind})
                  </Tag>
                  <Tag color="blue" className="num">
                    共 {selectedSkill.levels.length} 级
                  </Tag>
                  {selectedSkill.requiresShield ? <Tag color="cyan">需装备盾牌</Tag> : null}
                </>
              }
            />

            {detailMode === 'json' ? (
              <JsonPanel data={selectedSkill} title={`战斗技能 JSON · ${selectedSkill.id}`} />
            ) : (
              <>
                <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
                  <Descriptions.Item label="技能类型">
                    {SKILL_KIND_META[selectedSkill.kind].label} ({selectedSkill.kind})
                  </Descriptions.Item>
                  <Descriptions.Item label="等级档位">
                    <span className="num">Lv.1 – Lv.{selectedSkill.levels.length}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="武器限制">
                    {selectedSkill.requiredWeaponTypes?.length ? (
                      <Space size={[4, 4]} wrap>
                        {selectedSkill.requiredWeaponTypes.map((w) => (
                          <Tag key={w} color="orange">{WEAPON_LABELS[w] ?? w}</Tag>
                        ))}
                      </Space>
                    ) : (
                      <Text type="secondary">无武器限制</Text>
                    )}
                  </Descriptions.Item>
                  <Descriptions.Item label="特性标签">
                    {selectedTags && selectedTags.size > 0 ? (
                      <Space size={[4, 4]} wrap>
                        {SKILL_FEATURE_TAGS.filter((t) => selectedTags.has(t.key)).map((t) => (
                          <Tag key={t.key} color="blue">{t.label}</Tag>
                        ))}
                      </Space>
                    ) : (
                      <Text type="secondary">无特殊标签</Text>
                    )}
                  </Descriptions.Item>
                </Descriptions>

                <Divider orientation="left" orientationMargin={0} style={{ marginTop: 20, marginBottom: 12 }}>
                  1..{selectedSkill.levels.length} 完整等级阶梯表
                </Divider>

                <Table
                  size="small"
                  bordered
                  pagination={false}
                  rowKey="level"
                  columns={levelColumns}
                  dataSource={selectedSkill.levels}
                  scroll={{ x: 'max-content' }}
                />

                <Divider orientation="left" orientationMargin={0} style={{ marginTop: 22, marginBottom: 12 }}>
                  反向索引 · 可学习该技能的职业（{learners.length}）
                </Divider>

                {learners.length > 0 ? (
                  <Table
                    size="small"
                    bordered
                    pagination={false}
                    rowKey={(rec) => rec.job.id}
                    columns={learnerColumns}
                    dataSource={learners}
                  />
                ) : (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前无职业直接配置学习此技能" />
                )}
              </>
            )}
          </>
        ) : (
          <Empty description="请选择左侧战斗技能查看详情" />
        )}
      </div>
    </div>
  );
}
