// Global settings section for Whale Bots (Settings -> 鲸鱼娘 / Whale Bots).
// Exposes sidebar enablement, new-Home confirmation preference, hide bot-created workspaces,
// Desktop Pet bound bot selector, Desktop Pet Voice interaction toggle,
// and quick navigation into any bot's settings page.

import { useEffect, useState } from 'react';
import { botsStore, useBotsLocale, useBotsState } from '../store/bots-store';
import { BotAvatar } from './BotAvatar';
import { IconChevronRight, IconPlus } from './Icons';
import { Button, SettingsGroup, SettingsRow, SettingsSelect, Switch } from './Primitives';

export interface GlobalBotsSettingsProps {
  closeSettings?: () => void;
}

export function GlobalBotsSettings({ closeSettings }: GlobalBotsSettingsProps) {
  const { locale, tr } = useBotsLocale();
  const zh = locale === 'zh-CN';
  const botsEnabled = useBotsState((state) => state.botsEnabled);
  const skipNewHomeChatConfirm = useBotsState((state) => state.skipNewHomeChatConfirm);
  const hideBotCreatedWorkspaces = useBotsState((state) => state.hideBotCreatedWorkspaces);
  const petBotId = useBotsState((state) => state.petBotId);
  const bots = useBotsState((state) => state.bots);
  const voiceState = useBotsState((state) => state.voiceState);
  const [voiceBusy, setVoiceBusy] = useState(false);

  useEffect(() => {
    void botsStore.refreshVoiceState();
  }, []);

  const voiceEnabled = Boolean(voiceState?.enabled);
  const voiceUnavailable = voiceState?.reason === 'voice_unavailable' || voiceState?.state === 'unavailable';

  const handleToggleVoice = async () => {
    if (voiceBusy) return;
    setVoiceBusy(true);
    try {
      const next = await botsStore.toggleVoice(!voiceEnabled);
      if (next.ok === false || next.reason === 'voice_unavailable') {
        botsStore.pushToast({
          message: next.message || (zh ? '当前环境未检测到可用语音设备，已保持文字气泡模式' : 'Voice device unavailable; staying in text bubble mode'),
          tone: 'info',
        });
      }
    } finally {
      setVoiceBusy(false);
    }
  };

  return (
    <div className="dsh-bots-global-settings" data-dsh-bots-global-settings="">
      <SettingsGroup title={zh ? '队友入口与行为' : 'Teammate Behavior'}>
        <SettingsRow
          title={tr('settings.bots.enable', 'Enable bots')}
          description={zh
            ? '在侧栏工作区上方显示「大肥鱼队友」分组。关闭后仅隐藏入口并暂停响应，磁盘上的灵魂与记忆不会删除。'
            : 'Show the Whale Bots section above Workspaces in the sidebar. Turning off keeps all files on disk.'}
          control={(
            <Switch
              checked={botsEnabled}
              label={tr('settings.bots.enable', 'Enable bots')}
              onChange={(next) => void botsStore.updateGlobalSettings({ botsEnabled: next })}
            />
          )}
        />

        <SettingsRow
          title={tr('settings.bots.askNewHomeChat', 'Ask before a new Home Chat')}
          description={zh
            ? '重置大肥鱼队友的主对话前先弹出确认框。'
            : 'Show a confirmation dialog before starting a fresh Home Chat.'}
          control={(
            <Switch
              checked={!skipNewHomeChatConfirm}
              label={tr('settings.bots.askNewHomeChat', 'Ask before a new Home Chat')}
              onChange={(next) => void botsStore.updateGlobalSettings({ skipNewHomeChatConfirm: !next })}
            />
          )}
        />

        <SettingsRow
          title={zh ? '隐藏队友创建的工作区' : 'Hide bot-created workspaces'}
          description={zh
            ? '大肥鱼队友派生或接管的工作区仅展示在队友条目下，不在普通工作区列表中重复出现。'
            : 'Keep bot worker workspaces nested under their bot instead of duplicating them in Workspaces.'}
          control={(
            <Switch
              checked={hideBotCreatedWorkspaces}
              label={zh ? '隐藏队友创建的工作区' : 'Hide bot-created workspaces'}
              onChange={(next) => void botsStore.updateGlobalSettings({ hideBotCreatedWorkspaces: next })}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup title={zh ? '桌宠联动' : 'Desktop pet'}>
        <SettingsRow
          title={zh ? '桌宠绑定队友' : 'Desktop pet bound bot'}
          description={zh
            ? '桌宠小窗聊天、气泡提醒与快捷入口将连接所选大肥鱼队友的主对话。'
            : 'Connect desktop pet chat and bubble alerts to the selected bot’s Home Chat.'}
          control={(
            <SettingsSelect
              aria-label={zh ? '桌宠绑定队友' : 'Desktop pet bound bot'}
              variant="inline"
              size="sm"
              align="end"
              fallbackClassName="dsh-bots-pselect dsh-bots-global-select"
              value={petBotId ?? ''}
              options={[
                { id: '', label: zh ? '默认（首位队友）' : 'Default (first bot)' },
                ...bots.map((b) => ({ id: b.id, label: b.name })),
              ]}
              onChange={(next) => void botsStore.updateGlobalSettings({ petBotId: next || null })}
            />
          )}
        />

        <div data-dsh-bots-voice-row="">
          <SettingsRow
            title={zh ? '桌宠语音交互（支持插话打断）' : 'Desktop pet voice interaction'}
            badge={voiceState?.state && voiceState.state !== 'unavailable' ? (
              <span className="dsh-bots-badge">{voiceState.state}</span>
            ) : undefined}
            description={voiceUnavailable
              ? (zh
                ? '当前环境未检测到可用语音端点或麦克风，已自动保持文字气泡交互。'
                : 'No voice endpoint or microphone detected; staying in text bubble mode.')
              : (zh
                ? '开启桌宠低延迟语音对话，支持播报中途随时打断（Barge-in）并即时中止在途推理。'
                : 'Enable low-latency voice conversation with instant barge-in interruption.')}
            control={(
              <Switch
                checked={voiceEnabled}
                label={zh ? '桌宠语音交互' : 'Desktop pet voice interaction'}
                disabled={voiceBusy}
                dataVoiceSwitch
                onChange={() => void handleToggleVoice()}
              />
            )}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={zh ? `全部大肥鱼队友 (${bots.length})` : `All whale bots (${bots.length})`}
        action={(
          <Button
            variant="outline"
            size="sm"
            shape="pill"
            onClick={() => {
              botsStore.openModal({ kind: 'new-bot' });
            }}
          >
            <IconPlus size={12} />
            <span>{tr('bots.section.newBot', 'New bot')}</span>
          </Button>
        )}
      >
        {bots.length === 0 ? (
          <div className="dsh-bots-ui-empty">
            {zh ? '还没有创建大肥鱼队友，点击右上角「新建队友」开始。' : 'No bots yet. Create one to get started.'}
          </div>
        ) : (
          bots.map((bot) => (
            <button
              key={bot.id}
              type="button"
              className="dsh-bots-settings-nav-row"
              onClick={() => {
                closeSettings?.();
                botsStore.openBotSettings(bot.id, { host: 'page' });
              }}
            >
              <div className="dsh-bots-row-left">
                <BotAvatar
                  botId={bot.id}
                  avatar={bot.avatar}
                  avatarColor={bot.avatarColor}
                  name={bot.name}
                  size={28}
                  radius={8}
                  paused={bot.paused}
                />
                <div className="dsh-bots-global-bot-meta">
                  <div className="dsh-bots-global-bot-name">{bot.name}</div>
                  <div className="dsh-bots-muted dsh-bots-ellipsis">
                    {bot.description || (bot.paused ? tr('bots.row.paused', 'Paused') : (zh ? '已启用' : 'Active'))}
                  </div>
                </div>
              </div>
              <IconChevronRight size={14} className="dsh-bots-global-chevron" />
            </button>
          ))
        )}
      </SettingsGroup>
    </div>
  );
}
