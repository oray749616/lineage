import { SearchOutlined } from '@ant-design/icons';
import {
  Descriptions,
  Divider,
  Empty,
  Input,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Tree,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { DataNode } from 'antd/es/tree';
import { useMemo, useState } from 'react';
import {
  DetailHeader,
  EntityLink,
  JsonPanel,
  ModifiersTable,
  UnlockConditionTags,
} from '../components/Common';
import {
  ARCHETYPE_LABELS,
  formatNumber,
  getEntityText,
  getInheritedJobSkills,
  GROWTH_STATS,
  PRIMARY_STATS,
  SKILL_KIND_META,
} from '../data/formatters';
import type { DataIndex, InheritedSkillRow, JobData, PackData } from '../types';

const { Text } = Typography;

interface JobsViewProps {
  pack: PackData;
  index: DataIndex;
  selectedId: string | null;
  raceFilter: string;
  detailMode: 'readable' | 'json';
  onRaceFilterChange: (raceId: string) => void;
  onSelect: (id: string) => void;
  onJumpEntity: (id: string) => void;
  onDetailModeChange: (mode: 'readable' | 'json') => void;
}

const TIER_TAG_COLORS: readonly string[] = ['default', 'green', 'blue', 'gold'];

export function JobsView({
  pack,
  index,
  selectedId,
  raceFilter,
  detailMode,
  onRaceFilterChange,
  onSelect,
  onJumpEntity,
  onDetailModeChange,
}: JobsViewProps) {
  const [query, setQuery] = useState('');
  const [archetype, setArchetype] = useState<'all' | 'fighter' | 'mystic'>('all');
  const [skillScope, setSkillScope] = useState<'self' | 'inherited'>('inherited');
  const [skillQuery, setSkillQuery] = useState('');

  const effectiveRace =
    raceFilter === 'all' || index.raceMap.has(raceFilter)
      ? raceFilter
      : (pack.races[0]?.id ?? 'all');

  const { treeData, expandedKeys } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const keys: string[] = [];

    const matchesJob = (job: JobData): boolean => {
      if (archetype !== 'all' && job.archetype !== archetype) return false;
      if (!q) return true;
      const text = getEntityText(index.locale, job.id);
      return (
        text.name.toLowerCase().includes(q) ||
        job.id.toLowerCase().includes(q) ||
        text.desc.toLowerCase().includes(q)
      );
    };

    const buildNode = (job: JobData): DataNode | null => {
      const childrenJobs = (index.jobChildren.get(job.id) ?? [])
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id));
      const childNodes = childrenJobs
        .map(buildNode)
        .filter((node): node is DataNode => node !== null);
      const selfMatch = matchesJob(job);
      if (!selfMatch && childNodes.length === 0) return null;

      keys.push(job.id);
      const name = getEntityText(index.locale, job.id).name;
      const skillCount = job.learnableSkills.length;

      return {
        key: job.id,
        title: (
          <span className="tree-job-label" style={{ opacity: selfMatch ? 1 : 0.45 }}>
            <Tag color={TIER_TAG_COLORS[job.tier] ?? 'default'} style={{ marginInlineEnd: 4 }}>
              {job.tier}转
            </Tag>
            <span className="tree-job-name">{name}</span>
            {skillCount > 0 ? (
              <Text type="secondary" className="num" style={{ fontSize: 11, marginLeft: 6 }}>
                {skillCount}技
              </Text>
            ) : null}
          </span>
        ),
        children: childNodes,
      };
    };

    const targetRaces =
      effectiveRace === 'all'
        ? pack.races
        : pack.races.filter((r) => r.id === effectiveRace);

    const nodes: DataNode[] = [];
    for (const race of targetRaces) {
      const starters = (index.jobsByRace.get(race.id) ?? [])
        .filter((j) => j.tier === 0)
        .sort((a, b) => a.id.localeCompare(b.id));
      const raceChildNodes = starters
        .map(buildNode)
        .filter((n): n is DataNode => n !== null);

      if (effectiveRace === 'all') {
        if (raceChildNodes.length > 0) {
          keys.push(`race:${race.id}`);
          nodes.push({
            key: `race:${race.id}`,
            selectable: false,
            title: (
              <Text strong>
                {getEntityText(index.locale, race.id).name}（
                <span className="num">{(index.jobsByRace.get(race.id) ?? []).length}</span>）
              </Text>
            ),
            children: raceChildNodes,
          });
        }
      } else {
        nodes.push(...raceChildNodes);
      }
    }

    return { treeData: nodes, expandedKeys: keys };
  }, [pack.races, index, effectiveRace, archetype, query]);

  const selectedJob = (selectedId ? index.jobMap.get(selectedId) : undefined) ?? pack.jobs[0] ?? null;

  const raceSegmentedOptions = useMemo(() => {
    const opts = pack.races.map((r) => ({
      label: getEntityText(index.locale, r.id).name,
      value: r.id,
    }));
    return [{ label: '全部', value: 'all' }, ...opts];
  }, [pack.races, index.locale]);

  const { directRows, inheritedRows, filteredSkillRows } = useMemo(() => {
    if (!selectedJob) {
      return { directRows: [], inheritedRows: [], filteredSkillRows: [] };
    }
    const direct: InheritedSkillRow[] = selectedJob.learnableSkills
      .map((entry) => ({
        ...entry,
        sourceJobId: selectedJob.id,
        sourceJobTier: selectedJob.tier,
        isDirect: true,
      }))
      .sort(
        (a, b) =>
          a.requiredLevel - b.requiredLevel ||
          a.skillId.localeCompare(b.skillId) ||
          a.skillLevel - b.skillLevel,
      );
    const inherited = getInheritedJobSkills(index, selectedJob.id);
    const base = skillScope === 'self' ? direct : inherited;
    const sq = skillQuery.trim().toLowerCase();
    const filtered = sq
      ? base.filter((row) => {
          const name = getEntityText(index.locale, row.skillId).name.toLowerCase();
          return (
            name.includes(sq) ||
            row.skillId.toLowerCase().includes(sq) ||
            String(row.requiredLevel) === sq
          );
        })
      : base;
    return { directRows: direct, inheritedRows: inherited, filteredSkillRows: filtered };
  }, [selectedJob, index, skillScope, skillQuery]);

  const skillColumns: ColumnsType<InheritedSkillRow & { rowKey: string }> = [
    {
      title: '技能',
      dataIndex: 'skillId',
      sorter: (a, b) =>
        getEntityText(index.locale, a.skillId).name.localeCompare(
          getEntityText(index.locale, b.skillId).name,
          'zh-CN',
        ),
      render: (skillId: string) => {
        const sk = index.skillMap.get(skillId);
        const km = sk ? SKILL_KIND_META[sk.kind] : null;
        return (
          <Space size={4} wrap>
            <EntityLink id={skillId} index={index} onJump={onJumpEntity} />
            {km ? <Tag color={km.color}>{km.label}</Tag> : null}
          </Space>
        );
      },
    },
    {
      title: '技能等级',
      dataIndex: 'skillLevel',
      width: 96,
      align: 'right',
      sorter: (a, b) => a.skillLevel - b.skillLevel,
      render: (v: number) => <Text strong className="num">Lv.{v}</Text>,
    },
    {
      title: '需求等级',
      dataIndex: 'requiredLevel',
      width: 96,
      align: 'right',
      defaultSortOrder: 'ascend',
      sorter: (a, b) => a.requiredLevel - b.requiredLevel,
      render: (v: number) => <span className="num">Lv.{v}</span>,
    },
    {
      title: 'SP 消耗',
      dataIndex: 'spCost',
      width: 96,
      align: 'right',
      sorter: (a, b) => a.spCost - b.spCost,
      render: (v: number) => <span className="num">{formatNumber(v)}</span>,
    },
    {
      title: '金币',
      dataIndex: 'goldCost',
      width: 80,
      align: 'right',
      render: (v?: number) => <Text type="secondary" className="num">{v ? formatNumber(v) : '-'}</Text>,
    },
    {
      title: '习得',
      dataIndex: 'autoLearn',
      width: 78,
      render: (auto?: boolean) =>
        auto ? <Tag color="green">自动</Tag> : <Text type="secondary">手动</Text>,
    },
    ...(skillScope === 'inherited'
      ? [
          {
            title: '来源职业',
            key: 'sourceJob',
            width: 150,
            render: (_: unknown, row: InheritedSkillRow) =>
              row.isDirect ? (
                <Tag color="blue">本阶</Tag>
              ) : (
                <EntityLink
                  id={row.sourceJobId}
                  index={index}
                  onJump={onJumpEntity}
                  suffix={`${row.sourceJobTier}转`}
                />
              ),
          },
        ]
      : []),
  ];

  const ancestry = selectedJob ? (index.jobAncestry.get(selectedJob.id) ?? [selectedJob]) : [];
  const rootJob = ancestry[0];
  const childJobs = selectedJob ? (index.jobChildren.get(selectedJob.id) ?? []) : [];
  const primaryStats = selectedJob?.basePrimaryStats ?? rootJob?.basePrimaryStats;

  return (
    <div className="split-pane">
      <div className="split-left split-left-wide">
        <div className="pane-toolbar">
          <Segmented
            block
            size="small"
            value={effectiveRace}
            onChange={(val) => onRaceFilterChange(String(val))}
            options={raceSegmentedOptions}
          />
          <Space.Compact style={{ width: '100%' }}>
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="筛选职业名 / ID…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Select
              size="small"
              style={{ width: 108 }}
              value={archetype}
              onChange={setArchetype}
              options={[
                { label: '全部原型', value: 'all' },
                { label: '战士系', value: 'fighter' },
                { label: '法师系', value: 'mystic' },
              ]}
            />
          </Space.Compact>
        </div>

        <div className="pane-list-scroll">
          {treeData.length > 0 ? (
            <Tree
              blockNode
              showLine={{ showLeafIcon: false }}
              treeData={treeData}
              expandedKeys={expandedKeys}
              selectedKeys={selectedJob ? [selectedJob.id] : []}
              onSelect={(keys) => {
                const picked = keys[0];
                if (typeof picked === 'string' && !picked.startsWith('race:')) {
                  onSelect(picked);
                }
              }}
            />
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无匹配职业" />
          )}
        </div>
      </div>

      <div className="split-right">
        {selectedJob ? (
          <>
            <DetailHeader
              title={getEntityText(index.locale, selectedJob.id).name}
              id={selectedJob.id}
              desc={getEntityText(index.locale, selectedJob.id).desc}
              detailMode={detailMode}
              onDetailModeChange={onDetailModeChange}
              tags={
                <>
                  <Tag color={TIER_TAG_COLORS[selectedJob.tier] ?? 'default'}>{selectedJob.tier}转</Tag>
                  <Tag color={selectedJob.archetype === 'fighter' ? 'orange' : 'blue'}>
                    {ARCHETYPE_LABELS[selectedJob.archetype]}
                  </Tag>
                  <Tag color={selectedJob.canBeSubclass !== false ? 'green' : 'red'}>
                    {selectedJob.canBeSubclass !== false ? '可作副职' : '不可作副职'}
                  </Tag>
                </>
              }
            />

            {detailMode === 'json' ? (
              <JsonPanel data={selectedJob} title={`职业 JSON · ${selectedJob.id}`} />
            ) : (
              <>
                <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
                  <Descriptions.Item label="所属种族">
                    <EntityLink id={selectedJob.raceId} index={index} onJump={onJumpEntity} />
                  </Descriptions.Item>
                  <Descriptions.Item label="转职条件">
                    <UnlockConditionTags
                      conditions={selectedJob.unlockConditions}
                      index={index}
                      onJump={onJumpEntity}
                    />
                  </Descriptions.Item>
                  <Descriptions.Item label="转职父链" span={2}>
                    <Space size={4} wrap>
                      {ancestry.map((node, i) => (
                        <Space key={node.id} size={4}>
                          {i > 0 ? <Text type="secondary">→</Text> : null}
                          {node.id === selectedJob.id ? (
                            <Tag color="blue">
                              {node.tier}转 · {getEntityText(index.locale, node.id).name}
                            </Tag>
                          ) : (
                            <EntityLink
                              id={node.id}
                              index={index}
                              onJump={onJumpEntity}
                              suffix={`${node.tier}转`}
                            />
                          )}
                        </Space>
                      ))}
                    </Space>
                  </Descriptions.Item>
                  <Descriptions.Item label="下阶分支" span={2}>
                    {childJobs.length > 0 ? (
                      <Space size={[6, 6]} wrap>
                        {childJobs.map((child) => (
                          <EntityLink
                            key={child.id}
                            id={child.id}
                            index={index}
                            onJump={onJumpEntity}
                            suffix={`${child.tier}转`}
                          />
                        ))}
                      </Space>
                    ) : (
                      <Text type="secondary">已达最高转职阶段</Text>
                    )}
                  </Descriptions.Item>
                </Descriptions>

                <Divider orientation="left" orientationMargin={0} style={{ marginTop: 20, marginBottom: 12 }}>
                  <Space size={8}>
                    <span>六维基底属性</span>
                    <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                      {selectedJob.basePrimaryStats ? (
                        '（0 转本阶定义）'
                      ) : rootJob ? (
                        <>
                          继承自 <EntityLink id={rootJob.id} index={index} onJump={onJumpEntity} />
                        </>
                      ) : null}
                    </Text>
                  </Space>
                </Divider>

                {primaryStats ? (
                  <Descriptions bordered size="small" column={{ xs: 2, sm: 3, md: 6 }}>
                    {PRIMARY_STATS.map((ps) => (
                      <Descriptions.Item key={ps.key} label={ps.label}>
                        <Text strong className="num">
                          {primaryStats[ps.key]}
                        </Text>
                      </Descriptions.Item>
                    ))}
                  </Descriptions>
                ) : (
                  <Text type="secondary">无六维基底数据</Text>
                )}

                <Divider orientation="left" orientationMargin={0} style={{ marginTop: 20, marginBottom: 12 }}>
                  每级基础属性成长
                </Divider>

                <Descriptions bordered size="small" column={{ xs: 2, sm: 3, md: 6 }}>
                  {GROWTH_STATS.map((gs) => (
                    <Descriptions.Item key={gs.key} label={gs.label}>
                      <Text strong className="num val-pos">
                        +{formatNumber(selectedJob.baseStatGrowthPerLevel[gs.key])}
                      </Text>
                    </Descriptions.Item>
                  ))}
                </Descriptions>

                {selectedJob.passiveModifiers.length > 0 ? (
                  <>
                    <Divider orientation="left" orientationMargin={0} style={{ marginTop: 20, marginBottom: 12 }}>
                      职业固有被动修饰符（{selectedJob.passiveModifiers.length}）
                    </Divider>
                    <ModifiersTable modifiers={selectedJob.passiveModifiers} />
                  </>
                ) : null}

                <Divider orientation="left" orientationMargin={0} style={{ marginTop: 22, marginBottom: 12 }}>
                  可学习技能表
                </Divider>

                <div className="section-title-row" style={{ marginBottom: 10 }}>
                  <Segmented
                    size="small"
                    value={skillScope}
                    onChange={(val) => setSkillScope(val as 'self' | 'inherited')}
                    options={[
                      { label: `仅本阶 (${directRows.length})`, value: 'self' },
                      { label: `含父链全量继承 (${inheritedRows.length})`, value: 'inherited' },
                    ]}
                  />
                  <Input
                    allowClear
                    size="small"
                    style={{ width: 210 }}
                    prefix={<SearchOutlined />}
                    placeholder="过滤技能名 / 需求等级…"
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                  />
                </div>

                {filteredSkillRows.length > 0 ? (
                  <Table
                    size="small"
                    bordered
                    pagination={{ pageSize: 25, showSizeChanger: false, hideOnSinglePage: true }}
                    rowKey="rowKey"
                    columns={skillColumns}
                    dataSource={filteredSkillRows.map((row, i) => ({
                      ...row,
                      rowKey: `${row.sourceJobId}-${row.skillId}-${row.skillLevel}-${i}`,
                    }))}
                  />
                ) : (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      skillScope === 'self'
                        ? '本阶暂未配置专属可学技能，可切换「含父链全量继承」查看已继承技能'
                        : '未匹配到可学技能'
                    }
                  />
                )}
              </>
            )}
          </>
        ) : (
          <Empty description="请选择左侧职业查看详情" />
        )}
      </div>
    </div>
  );
}
