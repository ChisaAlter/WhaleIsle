// Bot Settings Drill-down Subpages C (3 of 12):
// 10. tools (Per-Bot MCP CRUD + paste parser)
// 11. skills (scan workspace skills & link up to 20)
// 12. sharing (export BotPackageV1 JSON + import review)

import { useCallback, useEffect, useState } from 'react';
import { BOT_LIMITS } from '../../shared/bot-types.js';
import {
  botToolDetail,
  parseBotToolPaste,
  validateBotToolServer,
} from '../../shared/bot-tools-schema.js';
import { botsStore, useBotsLocale } from '../store/bots-store';
import {
  RPC_METHODS,
  callBotRpc,
  listBotToolProblems,
  recordSkillDraft,
  saveRecordedSkill,
  type BotRecord,
  type BotSkillRecordDraftResult,
  type BotToolProblem,
} from '../store/rpc';
import { BotChevron, BotDisclosure } from './BotDisclosure';
import type { SubpageProps } from './BotSettingsSubpagesA';
import { Button, SettingsTextarea, Switch } from './Primitives';
import {
  IconAlertTriangle,
  IconCheck,
  IconCopy,
  IconDownload,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconTrash,
} from './Icons';

interface ToolServerRow {
  name: string;
  transport?: string;
  url?: string;
  command?: string;
  args?: string[];
}

export function BotToolsSubpage({ bot }: SubpageProps) {
  const { locale } = useBotsLocale();
  const zh = locale === 'zh-CN';
  const [servers, setServers] = useState<ToolServerRow[]>([]);
  const [problems, setProblems] = useState<BotToolProblem[]>([]);
  const [problemsOpen, setProblemsOpen] = useState(true);
  const [pasteInput, setPasteInput] = useState('');
  const [manualMode, setManualMode] = useState<'http' | 'stdio'>('http');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [editingName, setEditingName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [listRes, probRes] = await Promise.allSettled([
      callBotRpc<{ servers?: ToolServerRow[] }>(RPC_METHODS.TOOLS_LIST, { botId: bot.id }),
      listBotToolProblems(bot.id),
    ]);
    if (listRes.status === 'fulfilled') {
      setServers(Array.isArray(listRes.value?.servers) ? listRes.value.servers : []);
    } else {
      const err = listRes.reason;
      botsStore.pushToast({ message: err instanceof Error ? err.message : String(err), tone: 'error' });
    }
    if (probRes.status === 'fulfilled') {
      setProblems(probRes.value);
      if (probRes.value.length > 0) {
        setProblemsOpen(true);
      }
    } else {
      setProblems([]);
    }
  }, [bot.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleQuickPaste = async () => {
    setError(null);
    try {
      const parsed = parseBotToolPaste(pasteInput) as ToolServerRow;
      await callBotRpc(RPC_METHODS.TOOLS_ADD, { botId: bot.id, server: parsed });
      setPasteInput('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveManual = async () => {
    setError(null);
    const server: ToolServerRow = manualMode === 'http'
      ? { name: name.trim(), transport: 'http', url: url.trim() }
      : { name: name.trim(), command: command.trim(), args: argsText.trim() ? argsText.trim().split(/\s+/) : [] };
    const checked = validateBotToolServer(server);
    if (!checked.ok) {
      setError(checked.reason || 'Invalid tool server');
      return;
    }
    try {
      if (editingName) {
        await callBotRpc(RPC_METHODS.TOOLS_UPDATE, { botId: bot.id, name: editingName, patch: server });
      } else {
        await callBotRpc(RPC_METHODS.TOOLS_ADD, { botId: bot.id, server });
      }
      setEditingName(null);
      setName('');
      setUrl('');
      setCommand('');
      setArgsText('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="dsh-bots-psection">
      {/* Real-time per-bot MCP diagnostics from bots.tools.problems */}
      <div className="dsh-bots-pcard" data-dsh-bots-tools-problems={bot.id}>
        <div className="dsh-bots-row">
          <button
            type="button"
            className="dsh-bots-item-group-btn"
            style={{ width: 'auto', flex: 1 }}
            onClick={() => setProblemsOpen((prev) => !prev)}
          >
            <BotChevron open={problemsOpen} size={12} />
            {problems.length > 0 ? <IconAlertTriangle size={13} /> : <IconCheck size={13} />}
            <span>{zh ? '连接诊断状态' : 'Tool diagnostics'}</span>
            <span className={`dsh-bots-badge ${problems.length > 0 ? 'dsh-bots-badge-danger' : 'dsh-bots-badge-success'}`}>
              {problems.length > 0 ? problems.length : (zh ? '正常' : 'OK')}
            </span>
          </button>
          <button
            type="button"
            className="dsh-bots-pbtn dsh-bots-pbtn-xs dsh-bots-pbtn-icon"
            title={zh ? '刷新诊断' : 'Refresh diagnostics'}
            onClick={() => void load()}
          >
            <IconRefresh size={11} />
          </button>
        </div>
        <BotDisclosure open={problemsOpen}>
          {problems.length === 0 ? (
            <div className="dsh-bots-muted">
              {zh ? '所有外部工具配置与连接均正常。' : 'No tool configuration or connection problems detected.'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
              {problems.map((prob, idx) => (
                <div key={`${prob.server ?? prob.name ?? idx}-${idx}`} className="dsh-bots-timeline-entry">
                  <div className="dsh-bots-row">
                    <span style={{ fontWeight: 600, fontSize: 12 }}>
                      {prob.server || prob.name || (zh ? '未命名工具' : 'Tool server')}
                    </span>
                    <span className={`dsh-bots-badge ${prob.severity === 'warn' ? 'dsh-bots-badge-warn' : 'dsh-bots-badge-danger'}`}>
                      {prob.code || prob.severity || 'error'}
                    </span>
                  </div>
                  <div className="dsh-bots-muted">{prob.message}</div>
                </div>
              ))}
            </div>
          )}
        </BotDisclosure>
      </div>

      <div className="dsh-bots-pcard" style={{ gap: 7 }}>
        <div style={{ fontWeight: 600 }}>{zh ? '快速添加工具地址或启动命令' : 'Quick add tool URL or command'}</div>
        <div className="dsh-bots-row">
          <input
            type="text"
            className="dsh-bots-pinput"
            placeholder="https://mcp.example.com  /  npx -y @org/mcp-server"
            value={pasteInput}
            onChange={(e) => setPasteInput(e.target.value)}
          />
          <Button
            variant="primary"
            size="sm"
            shape="pill"
            disabled={!pasteInput.trim()}
            onClick={() => void handleQuickPaste()}
          >
            {zh ? '解析添加' : 'Add'}
          </Button>
        </div>
      </div>

      <div className="dsh-bots-pcard" style={{ gap: 7 }}>
        <div className="dsh-bots-row">
          <span style={{ fontWeight: 600 }}>
            {editingName ? (zh ? `编辑工具：${editingName}` : `Edit tool: ${editingName}`) : (zh ? '手动添加专属工具' : 'Add dedicated tool')}
          </span>
          <div className="dsh-bots-picker-seg">
            <button
              type="button"
              className="dsh-bots-picker-seg-btn"
              aria-pressed={manualMode === 'http'}
              onClick={() => setManualMode('http')}
            >
              HTTP
            </button>
            <button
              type="button"
              className="dsh-bots-picker-seg-btn"
              aria-pressed={manualMode === 'stdio'}
              onClick={() => setManualMode('stdio')}
            >
              Stdio
            </button>
          </div>
        </div>
        <input
          type="text"
          className="dsh-bots-pinput"
          placeholder={zh ? '服务名称（字母/数字/-/_）' : 'Server name'}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {manualMode === 'http' ? (
          <input
            type="text"
            className="dsh-bots-pinput"
            placeholder="https://mcp.example.com/sse"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        ) : (
          <>
            <input
              type="text"
              className="dsh-bots-pinput"
              placeholder={zh ? '可执行程序（如 npx / node）' : 'Executable (e.g. npx)'}
              value={command}
              onChange={(e) => setCommand(e.target.value)}
            />
            <input
              type="text"
              className="dsh-bots-pinput"
              placeholder={zh ? '启动参数（空格分隔）' : 'Arguments (space-separated)'}
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
            />
          </>
        )}
        {error && <div className="dsh-bots-error-text">{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
          {editingName && (
            <Button
              variant="outline"
              size="sm"
              shape="pill"
              onClick={() => {
                setEditingName(null);
                setName('');
                setUrl('');
                setCommand('');
                setArgsText('');
              }}
            >
              {zh ? '取消编辑' : 'Cancel'}
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            shape="pill"
            disabled={!name.trim()}
            onClick={() => void handleSaveManual()}
          >
            {editingName ? (zh ? '更新工具' : 'Update') : (zh ? '保存工具' : 'Save tool')}
          </Button>
        </div>
      </div>

      {servers.length === 0 ? (
        <div className="dsh-bots-empty">{zh ? '该队友尚未配置专属外部工具。' : 'No dedicated tools configured.'}</div>
      ) : (
        servers.map((srv) => (
          <div key={srv.name} className="dsh-bots-settings-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{srv.name}</div>
              <div className="dsh-bots-muted dsh-bots-ellipsis" style={{ fontFamily: 'var(--ds-font-family-code)' }}>
                {botToolDetail(srv)}
              </div>
            </div>
            <div style={{ display: 'inline-flex', gap: 3 }}>
              <button
                type="button"
                className="dsh-bots-pbtn dsh-bots-pbtn-xs dsh-bots-pbtn-icon"
                onClick={() => {
                  setEditingName(srv.name);
                  setName(srv.name);
                  if (srv.url) {
                    setManualMode('http');
                    setUrl(srv.url);
                  } else {
                    setManualMode('stdio');
                    setCommand(srv.command ?? '');
                    setArgsText((srv.args ?? []).join(' '));
                  }
                }}
              >
                <IconEdit size={11} />
              </button>
              <button
                type="button"
                className="dsh-bots-pbtn dsh-bots-pbtn-xs dsh-bots-pbtn-icon dsh-bots-pbtn-danger"
                onClick={async () => {
                  await callBotRpc(RPC_METHODS.TOOLS_REMOVE, { botId: bot.id, name: srv.name });
                  void load();
                }}
              >
                <IconTrash size={11} />
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

interface SkillProjectInfo {
  path: string;
  name: string;
  skills: string[];
}

export function BotSkillsSubpage({ bot }: SubpageProps) {
  const { locale } = useBotsLocale();
  const zh = locale === 'zh-CN';
  const linked = ((bot as BotRecord & { skillProjects?: string[] }).skillProjects ?? []);
  const [scanned, setScanned] = useState<SkillProjectInfo[]>([]);
  const [scanning, setScanning] = useState(false);
  const [customDir, setCustomDir] = useState('');
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [recordGoal, setRecordGoal] = useState('');
  const [recording, setRecording] = useState(false);
  const [savingSkill, setSavingSkill] = useState(false);
  const [recordResult, setRecordResult] = useState<BotSkillRecordDraftResult | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftMarkdown, setDraftMarkdown] = useState('');

  const handleRecordSkill = async () => {
    setRecording(true);
    setRecordResult(null);
    try {
      const res = await recordSkillDraft(bot.id, {
        ...(recordGoal.trim() ? { goal: recordGoal.trim() } : {}),
      });
      setRecordResult(res);
      if (res.ok !== false && (res.skillMd || res.markdown)) {
        setDraftName(res.name || 'recorded-skill');
        setDraftMarkdown(res.skillMd || res.markdown || '');
      }
    } catch (err) {
      botsStore.pushToast({ message: err instanceof Error ? err.message : String(err), tone: 'error' });
    } finally {
      setRecording(false);
    }
  };

  const handleSaveRecordedSkill = async () => {
    const nameVal = draftName.trim();
    const mdVal = draftMarkdown.trim();
    if (!nameVal || !mdVal || savingSkill) return;
    setSavingSkill(true);
    try {
      await saveRecordedSkill(bot.id, { name: nameVal, skillMd: mdVal });
      botsStore.pushToast({ message: zh ? `已保存技能「${nameVal}」` : `Saved skill "${nameVal}"`, tone: 'success' });
      setRecordResult(null);
      setRecordGoal('');
      setDraftName('');
      setDraftMarkdown('');
      setRecorderOpen(false);
      await scan();
    } catch (err) {
      botsStore.pushToast({ message: err instanceof Error ? err.message : String(err), tone: 'error' });
    } finally {
      setSavingSkill(false);
    }
  };

  const scan = useCallback(async () => {
    setScanning(true);
    try {
      const res = await callBotRpc<SkillProjectInfo[] | { projects?: SkillProjectInfo[] }>(
        RPC_METHODS.SKILL_PROJECTS_SCAN,
        { botId: bot.id },
      );
      setScanned(Array.isArray(res) ? res : (res?.projects ?? []));
    } catch (err) {
      botsStore.pushToast({ message: err instanceof Error ? err.message : String(err), tone: 'error' });
    } finally {
      setScanning(false);
    }
  }, [bot.id]);

  useEffect(() => {
    void scan();
  }, [scan]);

  const toggleProject = async (projectPath: string) => {
    const exists = linked.includes(projectPath);
    if (!exists && linked.length >= BOT_LIMITS.maxSkillProjects) {
      botsStore.pushToast({
        message: zh ? `最多关联 ${BOT_LIMITS.maxSkillProjects} 个技能目录` : `Max ${BOT_LIMITS.maxSkillProjects} skill projects`,
        tone: 'error',
      });
      return;
    }
    const next = exists ? linked.filter((p) => p !== projectPath) : [...linked, projectPath];
    await botsStore.updateBot(bot.id, { skillProjects: next } as Partial<BotRecord>);
  };

  return (
    <div className="dsh-bots-psection">
      {/* Record screen to learn a skill (gracefully handles capture_unavailable) */}
      <div className="dsh-bots-pcard" data-dsh-bots-skill-recorder={bot.id}>
        <button
          type="button"
          className="dsh-bots-item-group-btn"
          onClick={() => setRecorderOpen((prev) => !prev)}
        >
          <BotChevron open={recorderOpen} size={12} />
          <IconSparkles size={13} />
          <span style={{ fontWeight: 600 }}>{zh ? '录屏学技能' : 'Learn skill from screen'}</span>
          <span className="dsh-bots-badge dsh-bots-badge-accent">{zh ? '自动脱敏' : 'Redacted'}</span>
        </button>
        <BotDisclosure open={recorderOpen}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
            <div className="dsh-bots-muted">
              {zh
                ? '低频观察你的操作步骤，自动脱敏并生成可复用的技能说明草稿（需经你确认后才保存，绝不保留原始截图坐标或凭据）。'
                : 'Captures low-FPS steps, strips secrets and coordinates, and drafts a skill guide for your review.'}
            </div>
            <div className="dsh-bots-row">
              <input
                type="text"
                className="dsh-bots-pinput"
                placeholder={zh ? '描述要录制的流程目标（可选，如：导出周报）' : 'Describe workflow goal (optional)…'}
                value={recordGoal}
                onChange={(e) => setRecordGoal(e.target.value)}
              />
              <Button
                variant="primary"
                size="sm"
                shape="pill"
                disabled={recording}
                onClick={() => void handleRecordSkill()}
              >
                <IconSparkles size={12} />
                <span>{recording ? (zh ? '采集中…' : 'Recording…') : (zh ? '开始录制草稿' : 'Record draft')}</span>
              </Button>
            </div>

            {recordResult && (recordResult.ok === false || recordResult.reason === 'capture_unavailable') && (
              <div className="dsh-bots-timeline-entry" data-dsh-bots-capture-unavailable="true">
                <div style={{ fontWeight: 500, fontSize: 12 }}>
                  {zh ? '当前环境暂不支持屏幕采集' : 'Screen capture is unavailable in this environment'}
                </div>
                <div className="dsh-bots-muted">
                  {recordResult.message
                    || (zh
                      ? '未检测到桌面录屏权限或处于无头模式，可改为直接手动关联下方工作区技能目录。'
                      : 'Desktop capture permission or display is unavailable. You can link a local skill folder below.')}
                </div>
              </div>
            )}

            {recordResult && recordResult.ok !== false && draftMarkdown && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="dsh-bots-row">
                  <span className="dsh-bots-muted">
                    {zh
                      ? `已生成草稿（采样 ${recordResult.framesCaptured ?? 0} 帧）`
                      : `Draft ready (${recordResult.framesCaptured ?? 0} frames)`}
                  </span>
                  {(recordResult.redactedCount ?? 0) > 0 && (
                    <span className="dsh-bots-badge dsh-bots-badge-warn">
                      {zh ? `已脱敏 ${recordResult.redactedCount} 处` : `${recordResult.redactedCount} redacted`}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  className="dsh-bots-pinput"
                  placeholder={zh ? '技能名称（英文短标识）' : 'Skill name'}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                />
                <SettingsTextarea
                  mono
                  rows={5}
                  value={draftMarkdown}
                  onChange={(e) => setDraftMarkdown(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <Button
                    variant="outline"
                    size="sm"
                    shape="pill"
                    onClick={() => {
                      setRecordResult(null);
                      setDraftMarkdown('');
                    }}
                  >
                    {zh ? '丢弃' : 'Discard'}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    shape="pill"
                    disabled={!draftName.trim() || !draftMarkdown.trim() || savingSkill}
                    onClick={() => void handleSaveRecordedSkill()}
                  >
                    <IconCheck size={11} />
                    <span>{savingSkill ? (zh ? '保存中…' : 'Saving…') : (zh ? '确认保存技能' : 'Save skill')}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </BotDisclosure>
      </div>

      <div className="dsh-bots-row">
        <span className="dsh-bots-muted">
          {zh ? `已关联工作区技能目录：${linked.length} / ${BOT_LIMITS.maxSkillProjects}` : `Linked skill projects: ${linked.length} / ${BOT_LIMITS.maxSkillProjects}`}
        </span>
        <Button variant="outline" size="sm" shape="pill" disabled={scanning} onClick={() => void scan()}>
          <IconRefresh size={11} />
          <span>{scanning ? (zh ? '扫描中…' : 'Scanning…') : (zh ? '重新扫描' : 'Rescan')}</span>
        </Button>
      </div>

      <div className="dsh-bots-row">
        <input
          type="text"
          className="dsh-bots-pinput"
          placeholder={zh ? '手动输入包含技能说明的目录路径…' : 'Add a folder path containing a skill…'}
          value={customDir}
          onChange={(e) => setCustomDir(e.target.value)}
        />
        <Button
          variant="primary"
          size="sm"
          shape="pill"
          aria-label={zh ? '关联技能目录' : 'Link skill folder'}
          disabled={!customDir.trim()}
          onClick={() => {
            const dir = customDir.trim();
            setCustomDir('');
            if (!linked.includes(dir)) {
              void toggleProject(dir);
            }
          }}
        >
          <IconPlus size={12} />
        </Button>
      </div>

      {scanned.map((proj) => {
        const isLinked = linked.includes(proj.path);
        return (
          <div key={proj.path} className="dsh-bots-settings-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{proj.name}</div>
              <div className="dsh-bots-muted dsh-bots-ellipsis">{proj.skills.join(', ')}</div>
              <div className="dsh-bots-muted dsh-bots-ellipsis" style={{ fontFamily: 'var(--ds-font-family-code)', fontSize: 11 }}>
                {proj.path}
              </div>
            </div>
            <Switch
              checked={isLinked}
              label={proj.name || proj.path}
              onChange={() => void toggleProject(proj.path)}
            />
          </div>
        );
      })}

      {linked
        .filter((p) => !scanned.some((s) => s.path === p))
        .map((pathStr) => (
          <div key={pathStr} className="dsh-bots-settings-row">
            <span className="dsh-bots-ellipsis" style={{ fontFamily: 'var(--ds-font-family-code)', fontSize: 12 }}>{pathStr}</span>
            <button
              type="button"
              className="dsh-bots-pbtn dsh-bots-pbtn-xs dsh-bots-pbtn-danger"
              onClick={() => void toggleProject(pathStr)}
            >
              {zh ? '移除' : 'Remove'}
            </button>
          </div>
        ))}
    </div>
  );
}

export function BotSharingSubpage({ bot }: SubpageProps) {
  const { locale } = useBotsLocale();
  const zh = locale === 'zh-CN';
  const [includeSkills, setIncludeSkills] = useState(true);
  const [includeTopics, setIncludeTopics] = useState(false);
  const [exportedJson, setExportedJson] = useState('');
  const [redactedCount, setRedactedCount] = useState(0);
  const [importJson, setImportJson] = useState('');
  const [reviewResult, setReviewResult] = useState<{ manifest?: Record<string, unknown>; warnings?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const exportPkg = async () => {
    setBusy(true);
    try {
      const res = await callBotRpc<{ packageJson?: string; manifest?: unknown; files?: unknown; redactedCount?: number; redactions?: number }>(
        RPC_METHODS.SHARE_PREPARE,
        { botId: bot.id, includeSkills, includeMemoryTopics: includeTopics },
      );
      const jsonText = res?.packageJson ?? JSON.stringify(res, null, 2);
      setExportedJson(jsonText);
      setRedactedCount(res?.redactedCount ?? res?.redactions ?? 0);
    } catch (err) {
      botsStore.pushToast({ message: err instanceof Error ? err.message : String(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const reviewImport = async () => {
    setBusy(true);
    try {
      const parsed = JSON.parse(importJson);
      const res = await callBotRpc<{ manifest?: Record<string, unknown>; warnings?: string[] }>('bots.share.review', {
        packageData: parsed,
        packageJson: importJson,
      });
      setReviewResult(res);
    } catch (err) {
      botsStore.pushToast({ message: err instanceof Error ? err.message : String(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const confirmImport = async () => {
    setBusy(true);
    try {
      const parsed = JSON.parse(importJson);
      await botsStore.createBot({ fromPackage: parsed });
      setImportJson('');
      setReviewResult(null);
      botsStore.pushToast({ message: zh ? '已从分享包创建机器人' : 'Bot created from package', tone: 'success' });
    } catch (err) {
      botsStore.pushToast({ message: err instanceof Error ? err.message : String(err), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dsh-bots-psection">
      <div className="dsh-bots-pcard" style={{ gap: 8 }}>
        <div style={{ fontWeight: 600 }}>{zh ? '导出队友配置包' : 'Export share package'}</div>
        <div className="dsh-bots-muted">
          {zh ? '自动剥离隐私记忆与密钥凭证，仅导出人设、技能与公开配置。' : 'Automatically strips private memory and credentials.'}
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" className="dsh-bots-checkbox" checked={includeSkills} onChange={(e) => setIncludeSkills(e.target.checked)} />
          <span>{zh ? '包含已配置的技能' : 'Include configured skills'}</span>
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" className="dsh-bots-checkbox" checked={includeTopics} onChange={(e) => setIncludeTopics(e.target.checked)} />
          <span>{zh ? '包含整理后的主题笔记' : 'Include topic knowledge notes'}</span>
        </label>
        <div style={{ display: 'flex', gap: 6 }}>
          <Button
            variant="primary"
            size="sm"
            shape="pill"
            disabled={busy}
            onClick={() => void exportPkg()}
          >
            <IconDownload size={11} />
            <span>{zh ? '生成分享包' : 'Generate package'}</span>
          </Button>
          {exportedJson && (
            <Button
              variant="outline"
              size="sm"
              shape="pill"
              onClick={() => {
                void botsStore.copyToClipboard(exportedJson).then((ok) => {
                  botsStore.pushToast({ message: ok ? (zh ? '已复制分享包内容' : 'Copied package') : 'Copy failed', tone: ok ? 'success' : 'error' });
                });
              }}
            >
              <IconCopy size={11} />
              <span>{zh ? '复制内容' : 'Copy package'}</span>
            </Button>
          )}
        </div>
        {exportedJson && (
          <>
            {redactedCount > 0 && (
              <span className="dsh-bots-badge dsh-bots-badge-warn">
                {zh ? `已自动脱敏 ${redactedCount} 处敏感文本` : `Redacted ${redactedCount} secret lines`}
              </span>
            )}
            <SettingsTextarea mono rows={6} readOnly value={exportedJson} />
          </>
        )}
      </div>

      <div className="dsh-bots-pcard" style={{ gap: 8 }}>
        <div style={{ fontWeight: 600 }}>{zh ? '导入审核外部队友包' : 'Review & import package'}</div>
        <SettingsTextarea
          mono
          rows={4}
          placeholder={zh ? '粘贴分享包内容…' : 'Paste shared bot package…'}
          value={importJson}
          onChange={(e) => {
            setImportJson(e.target.value);
            setReviewResult(null);
          }}
        />
        <div style={{ display: 'flex', gap: 6 }}>
          <Button
            variant="outline"
            size="sm"
            shape="pill"
            disabled={!importJson.trim() || busy}
            onClick={() => void reviewImport()}
          >
            {zh ? '校验并预览' : 'Review package'}
          </Button>
          {reviewResult && (
            <Button
              variant="primary"
              size="sm"
              shape="pill"
              disabled={busy}
              onClick={() => void confirmImport()}
            >
              {zh ? '确认导入并创建' : 'Confirm import'}
            </Button>
          )}
        </div>
        {reviewResult?.manifest && (
          <div className="dsh-bots-muted">
            {zh ? '已通过校验：' : 'Validated: '}
            <strong>{String(reviewResult.manifest.name ?? '')}</strong>
            {reviewResult.manifest.purpose ? ` — ${String(reviewResult.manifest.purpose)}` : ''}
          </div>
        )}
      </div>
    </div>
  );
}
