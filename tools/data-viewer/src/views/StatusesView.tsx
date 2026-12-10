import { SearchOutlined } from '@ant-design/icons';
import {
  Button,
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
import { DetailHeader, EntityLink, JsonPanel, ModifiersTable } from '../components/Common';
import {
  CONTROL_LABELS,
  DAMAGE_TYPE_LABELS,
  formatCooldown,
  formatNumber,
  formatPct,
  getEntityText,
  RESIST_LABELS,
  SKILL_KIND_META,
  STATUS_CATEGORY_META,
} from '../data/formatters';
import type {
  DataIndex,
  PackData,
  StatusCategory,
  StatusEffectData,
  StatusSourceRecord,
} from '../types';

const { Text } = Typography;

interface StatusesViewProps {
  pack: PackData;
  index: DataIndex;
  selectedId: string | null;
  detailMode: 'readable' | 'json';
  onSelect: (id: string) => void;
  onJumpEntity: (id: string) => void;
  onDetailModeChange: (mode: 'readable' | 'json') => void;
}

export function StatusesView({
  pack,
  index,
  selectedId,
  detailMode,
  onSelect,
  onJumpEntity,
  onDetailModeChange,
}: StatusesViewProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | StatusCategory>('all');
  const [stackGroup, setStackGroup] = useState<string>('all');
  const [control, setControl] = useState<string>('all');
  const [cleanseable, setCleanseable] = useState<'all' | 'yes' | 'no'>('all');

  const stackGroupOptions = useMemo(() => {
    const groups = Array.from(index.statusesByStackGroup.keys()).sort();
    return [
      { label: `全部 stackGroup (${groups.length})`, value: 'all' },
      ...groups.map((g) => ({
        label: `${g} (${index.statusesByStackGroup.get(g)?.length ?? 0})`,
        value: g,
      })),
    ];
  }, [index.statusesByStackGroup]);

  const filteredStatuses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pack.statuses.filter((st) => {
      if (category !== 'all' && st.category !== category) return false;
      if (stackGroup !== 'all' && st.stackGroup !== stackGroup) return false;
      if (control === 'any' && !st.control) return false;
      if (control === 'none' && st.control) return false;
      if (control !== 'all' && control !== 'any' && control !== 'none' && st.control !== control) {
        return false;
      }
      const isCleanse = st.cleanseable !== false;
      if (cleanseable === 'yes' && !isCleanse) return false;
      if (cleanseable === 'no' && isCleanse) return false;

      if (q) {
        const text = getEntityText(index.locale, st.id);
        if (
          !text.name.toLowerCase().includes(q) &&
          !st.id.toLowerCase().includes(q) &&
          !text.desc.toLowerCase().includes(q) &&
          !st.stackGroup.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [pack.statuses, index.locale, query, category, stackGroup, control, cleanseable]);

  const selectedStatus: StatusEffectData | null = useMemo(() => {
    const found = selectedId ? index.statusMap.get(selectedId) : undefined;
    if (found && (filteredStatuses.length === 0 || filteredStatuses.some((s) => s.id === found.id))) {
      return found;
    }
    return filteredStatuses[0] ?? pack.statuses[0] ?? null;
  }, [selectedId, index.statusMap, filteredStatuses, pack.statuses]);

  const hasFilters =
    category !== 'all' ||
    stackGroup !== 'all' ||
    control !== 'all' ||
    cleanseable !== 'all' ||
    query.trim() !== '';

  const resetFilters = (): void => {
    setCategory('all');
    setStackGroup('all');
    setControl('all');
    setCleanseable('all');
    setQuery('');
  };

  const sources = useMemo(() => {
    if (!selectedStatus) return [];
    const map = index.statusSources.get(selectedStatus.id);
    return map ? Array.from(map.values()) : [];
  }, [selectedStatus, index.statusSources]);

  const sourceColumns: ColumnsType<StatusSourceRecord> = [
    {
      title: '来源技能',
      key: 'skill',
      render: (_, rec) => {
        const km = SKILL_KIND_META[rec.skill.kind];
        return (
          <Space size={4}>
            <EntityLink id={rec.skill.id} index={index} onJump={onJumpEntity} />
            <Tag color={km.color}>{km.label}</Tag>
          </Space>
        );
      },
    },
    {
      title: '触发方式',
      key: 'mode',
      width: 110,
      render: (_, rec) => {
        const first = rec.usages[0];
        if (!first) return '-';
        if (first.mode === 'toggle') return <Tag color="purple">开关开启</Tag>;
        return (
          <Tag color={first.target === 'self' ? 'green' : 'red'}>
            施加→{first.target === 'self' ? '自身' : '敌人'}
          </Tag>
        );
      },
    },
    {
      title: '关联技能等级',
      key: 'levels',
      align: 'right',
      render: (_, rec) => {
        const lvs = rec.usages.map((u) => u.level).sort((a, b) => a - b);
        const min = lvs[0] ?? 1;
        const max = lvs[lvs.length - 1] ?? min;
        return (
          <Text strong className="num">
            {min === max ? `Lv.${min}` : `Lv.${min}–${max} (${lvs.length}级)`}
          </Text>
        );
      },
    },
    {
      title: '几率',
      key: 'chance',
      width: 84,
      align: 'right',
      render: (_, rec) => {
        const uniq = Array.from(new Set(rec.usages.map((u) => u.chance)));
        return <span className="num">{uniq.map((c) => formatPct(c, false)).join(' / ')}</span>;
      },
    },
    {
      title: '持续时间',
      key: 'duration',
      width: 110,
      align: 'right',
      render: (_, rec) => {
        const first = rec.usages[0];
        if (first?.mode === 'toggle') return <Text type="secondary">持续至关闭</Text>;
        const uniq = Array.from(
          new Set(rec.usages.map((u) => u.durationMs).filter((d): d is number => d !== null)),
        );
        return <span className="num">{uniq.map(formatCooldown).join(' / ')}</span>;
      },
    },
  ];

  const siblings = selectedStatus ? (index.statusesByStackGroup.get(selectedStatus.stackGroup) ?? []) : [];
  const hasPeriodic =
    selectedStatus !== null &&
    (selectedStatus.dotDamagePerTick !== undefined ||
      selectedStatus.hotHpPerTick !== undefined ||
      selectedStatus.hotMpPerTick !== undefined ||
      selectedStatus.mpDrainPerTick !== undefined);

  return (
    <div className="split-pane">
      <div className="split-left">
        <div className="pane-toolbar">
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined />}
            placeholder="搜索状态名 / ID / stackGroup…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Segmented
            block
            size="small"
            value={category}
            onChange={(val) => setCategory(val as 'all' | StatusCategory)}
            options={[
              { label: '全部', value: 'all' },
              { label: '增益', value: 'buff' },
              { label: '减益', value: 'debuff' },
              { label: '开关', value: 'toggle' },
            ]}
          />
          <Select
            size="small"
            showSearch
            optionFilterProp="label"
            value={stackGroup}
            onChange={setStackGroup}
            options={stackGroupOptions}
          />
          <div className="inline-filter-row">
            <Select
              size="small"
              style={{ flex: 1 }}
              value={control}
              onChange={setControl}
              options={[
                { label: '全部控制类型', value: 'all' },
                { label: '仅含控制', value: 'any' },
                { label: '眩晕 (stun)', value: 'stun' },
                { label: '睡眠 (sleep)', value: 'sleep' },
                { label: '沉默 (silence)', value: 'silence' },
                { label: '束缚 (root)', value: 'root' },
                { label: '无控制', value: 'none' },
              ]}
            />
            <Select
              size="small"
              style={{ width: 108 }}
              value={cleanseable}
              onChange={setCleanseable}
              options={[
                { label: '净化：全部', value: 'all' },
                { label: '可净化', value: 'yes' },
                { label: '不可净化', value: 'no' },
              ]}
            />
          </div>
          <div className="filter-count-bar">
            <Text type="secondary" style={{ fontSize: 12 }}>
              匹配 <Text strong className="num">{filteredStatuses.length}</Text> / {pack.statuses.length}
            </Text>
            {hasFilters ? (
              <Button type="link" size="small" style={{ padding: 0, height: 'auto' }} onClick={resetFilters}>
                重置筛选
              </Button>
            ) : null}
          </div>
        </div>

        <div className="pane-list-scroll">
          {filteredStatuses.length > 0 ? (
            <div className="flat-list">
              {filteredStatuses.map((st) => {
                const cm = STATUS_CATEGORY_META[st.category];
                const isSelected = selectedStatus?.id === st.id;
                const isCleanse = st.cleanseable !== false;
                return (
                  <button
                    key={st.id}
                    type="button"
                    className={`flat-list-item${isSelected ? ' is-selected' : ''}`}
                    onClick={() => onSelect(st.id)}
                  >
                    <div className="flat-list-item-top">
                      <span className="flat-list-item-name">
                        {getEntityText(index.locale, st.id).name}
                      </span>
                      <Tag color={cm.color} style={{ margin: 0 }}>{cm.short}</Tag>
                    </div>
                    <div className="flat-list-item-id">{st.id}</div>
                    <div className="flat-list-item-tags">
                      <Tag style={{ margin: 0, fontSize: 11 }} className="mono-id">
                        {st.stackGroup} #{st.stackOrder}
                      </Tag>
                      {st.control ? (
                        <Tag color="red" style={{ margin: 0, fontSize: 11 }}>
                          {CONTROL_LABELS[st.control]}
                        </Tag>
                      ) : null}
                      {isCleanse ? (
                        <Tag color="cyan" style={{ margin: 0, fontSize: 11 }}>
                          可净化
                        </Tag>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无匹配状态效果" />
          )}
        </div>
      </div>

      <div className="split-right">
        {selectedStatus ? (
          <>
            <DetailHeader
              title={getEntityText(index.locale, selectedStatus.id).name}
              id={selectedStatus.id}
              desc={getEntityText(index.locale, selectedStatus.id).desc}
              detailMode={detailMode}
              onDetailModeChange={onDetailModeChange}
              tags={
                <>
                  <Tag color={STATUS_CATEGORY_META[selectedStatus.category].color}>
                    {STATUS_CATEGORY_META[selectedStatus.category].label}
                  </Tag>
                  {selectedStatus.control ? (
                    <Tag color="red">
                      控制：{CONTROL_LABELS[selectedStatus.control]} ({selectedStatus.control})
                    </Tag>
                  ) : null}
                  {selectedStatus.breakOnDamage ? <Tag color="orange">受击立即解除</Tag> : null}
                  <Tag color={selectedStatus.cleanseable !== false ? 'cyan' : 'default'}>
                    {selectedStatus.cleanseable !== false ? '可净化' : '不可净化'}
                  </Tag>
                  {selectedStatus.persistOnDeath ? <Tag color="gold">死亡保留</Tag> : null}
                </>
              }
            />

            {detailMode === 'json' ? (
              <JsonPanel data={selectedStatus} title={`状态 JSON · ${selectedStatus.id}`} />
            ) : (
              <>
                <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
                  <Descriptions.Item label="互斥分组 (stackGroup)">
                    <Text code>{selectedStatus.stackGroup}</Text>
                  </Descriptions.Item>
                  <Descriptions.Item label="覆盖优先级 (stackOrder)">
                    <Text strong className="num">#{selectedStatus.stackOrder}</Text>
                  </Descriptions.Item>
                  <Descriptions.Item label="最大叠层 (maxStacks)">
                    <span className="num">{selectedStatus.maxStacks ?? 1}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="抵抗属性 (resistStat)">
                    {RESIST_LABELS[selectedStatus.resistStat ?? 'none'] ?? selectedStatus.resistStat}
                  </Descriptions.Item>
                  <Descriptions.Item label="周期结算间隔">
                    <span className="num">
                      {selectedStatus.tickIntervalMs
                        ? formatCooldown(selectedStatus.tickIntervalMs)
                        : '无周期效果'}
                    </span>
                  </Descriptions.Item>
                  <Descriptions.Item label="死亡保留">
                    {selectedStatus.persistOnDeath ? '是' : '否'}
                  </Descriptions.Item>
                  {siblings.length > 1 ? (
                    <Descriptions.Item label={`同组优先级阶梯 (${siblings.length})`} span={3}>
                      <Space size={[6, 6]} wrap>
                        {siblings.map((sib) =>
                          sib.id === selectedStatus.id ? (
                            <Tag key={sib.id} color="blue" className="num">
                              #{sib.stackOrder} {getEntityText(index.locale, sib.id).name}（当前）
                            </Tag>
                          ) : (
                            <EntityLink
                              key={sib.id}
                              id={sib.id}
                              index={index}
                              onJump={onJumpEntity}
                              suffix={`#${sib.stackOrder}`}
                            />
                          ),
                        )}
                      </Space>
                    </Descriptions.Item>
                  ) : null}
                </Descriptions>

                {hasPeriodic ? (
                  <>
                    <Divider orientation="left" orientationMargin={0} style={{ marginTop: 20, marginBottom: 12 }}>
                      周期结算效果（每 {formatCooldown(selectedStatus.tickIntervalMs)}）
                    </Divider>
                    <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
                      {selectedStatus.dotDamagePerTick !== undefined ? (
                        <Descriptions.Item label="持续伤害 (DoT)">
                          <Text strong className="num val-neg">
                            {formatNumber(selectedStatus.dotDamagePerTick)}{' '}
                            {selectedStatus.dotDamageType
                              ? DAMAGE_TYPE_LABELS[selectedStatus.dotDamageType]
                              : ''}
                          </Text>
                        </Descriptions.Item>
                      ) : null}
                      {selectedStatus.hotHpPerTick !== undefined ? (
                        <Descriptions.Item label="周期回血 (HoT)">
                          <Text strong className="num val-pos">
                            +{formatNumber(selectedStatus.hotHpPerTick)} HP
                          </Text>
                        </Descriptions.Item>
                      ) : null}
                      {selectedStatus.hotMpPerTick !== undefined ? (
                        <Descriptions.Item label="周期回蓝">
                          <Text strong className="num val-pos">
                            +{formatNumber(selectedStatus.hotMpPerTick)} MP
                          </Text>
                        </Descriptions.Item>
                      ) : null}
                      {selectedStatus.mpDrainPerTick !== undefined ? (
                        <Descriptions.Item label="开关持续耗蓝">
                          <Text strong className="num val-neg">
                            -{formatNumber(selectedStatus.mpDrainPerTick)} MP
                          </Text>
                        </Descriptions.Item>
                      ) : null}
                    </Descriptions>
                  </>
                ) : null}

                <Divider orientation="left" orientationMargin={0} style={{ marginTop: 20, marginBottom: 12 }}>
                  属性修饰符（{selectedStatus.modifiers?.length ?? 0}）
                </Divider>

                <ModifiersTable
                  modifiers={selectedStatus.modifiers}
                  emptyText="此状态不提供直接属性修饰符"
                />

                <Divider orientation="left" orientationMargin={0} style={{ marginTop: 22, marginBottom: 12 }}>
                  反向索引 · 施加 / 开启该状态的技能（{sources.length}）
                </Divider>

                {sources.length > 0 ? (
                  <Table
                    size="small"
                    bordered
                    pagination={false}
                    rowKey={(rec) => rec.skill.id}
                    columns={sourceColumns}
                    dataSource={sources}
                  />
                ) : (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前无战斗技能引用此状态" />
                )}
              </>
            )}
          </>
        ) : (
          <Empty description="请选择左侧状态查看详情" />
        )}
      </div>
    </div>
  );
}
