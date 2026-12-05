/* Hand-authored client bundle; follows Harness's settings primitives and Remote wire. */
window.__ModuleLoader__.load({
  id: 'dsh-deepseek-tools',
  factory: require => {
    const { createElement: h, useState, useEffect, useRef } = require('react');
    const {
      Button, Input, Switch, SettingsSelect, Tag, Toast,
      SettingsPage, SettingsPageHeader, SettingsGroup, SettingsRow, SettingsFieldRow, SettingsDirtyBar,
    } = require('@deepseek-ai/dsh-client-ui-primitives');
    const NS = 'dsh-deepseek-tools';
    const dictionaries = {
      zh: {
        nav: 'DeepSeek API',
        title: 'DeepSeek API',
        intro: '让 AI 生成语音、转录音频和识别文档。启用后，工具会出现在对话的可用工具中，按 DeepSeek 接口价格另行计费。',
        groupConnection: '接口连接',
        groupCapabilities: '能力开关',
        endpoint: 'API 基础地址',
        endpointHint: '包含 /v1/tools，不含 /tts 等操作名。第三方网关需支持这些接口。',
        ref: '凭据引用',
        refHint: '默认复用 DEEPSEEK_API_KEY；更改此处不会修改现有聊天模型配置。',
        key: 'API Key',
        keyHint: '留空保留已存凭据。新密钥写入凭据存储，同一引用的其他提供方也会使用它；需要独立密钥时先更改引用名。',
        configured: '已配置',
        missing: '尚未配置',
        dirty: '有未保存的更改',
        discard: '放弃',
        save: '保存更改',
        reload: '重新加载',
        loading: '正在加载…',
        tts: '语音合成（TTS）',
        ttsHint: '把文字生成可下载的 WAV 音频。',
        asr: '音频转文字（ASR）',
        asrHint: '上传音频识别文字：PCM WAV / Ogg Opus，最多 8 MiB、120 秒。不替换本地麦克风输入。',
        ocr: '文档识别（OCR）',
        ocrHint: '上传 PDF、Word、PowerPoint 或图片，最多 100 MiB、1,000 页。完整结果保留为文件。',
        voice: '默认音色',
        stella: 'Stella · 女声',
        tide: 'Tide · 男声',
        markdown: '朗读前移除 Markdown 格式',
        web: '搜索与网页读取',
        webHint: '沿用现有 web_search / web_fetch 工具。打开「插件管理」，在「DeepSeek 网页搜索与抓取 API」或「网页搜索与读取工具」中配置搜索提供方，即可使用 DeepSeek Search / Fetch 接口。',
        webOpen: '打开插件管理',
        docs: '官方接口文档',
        invalidEndpoint: '请输入不含用户名、密码、查询参数和片段的 HTTP(S) 基础地址。',
        invalidRef: '凭据引用必须是环境变量名称，例如 DEEPSEEK_API_KEY。',
        keyInvalid: 'API Key 必须是非空的可打印 ASCII 字符，不能包含空格或换行。',
        unavailable: '应用接口配置不可用，请更新或重启桌面应用。',
        partial: '密钥已保存，但功能设置保存失败：',
        conflict: '配置已在其他窗口更改；请重新加载后再保存。',
      },
      en: {
        nav: 'DeepSeek API',
        title: 'DeepSeek API',
        intro: 'Let AI generate speech, transcribe audio and recognize documents. Enabled tools become available in conversations and incur separate DeepSeek API charges.',
        groupConnection: 'API connection',
        groupCapabilities: 'Capabilities',
        endpoint: 'API base URL',
        endpointHint: 'Include /v1/tools, without an operation such as /tts. Custom gateways must support these APIs.',
        ref: 'Credential reference',
        refHint: 'Reuses DEEPSEEK_API_KEY by default. Changing this does not change chat model settings.',
        key: 'API key',
        keyHint: 'Leave blank to keep the stored credential. Providers sharing this reference will use the new key too; change the reference first for a separate key.',
        configured: 'Configured',
        missing: 'Not configured',
        dirty: 'Unsaved changes',
        discard: 'Discard',
        save: 'Save changes',
        reload: 'Reload',
        loading: 'Loading…',
        tts: 'Text to speech (TTS)',
        ttsHint: 'Generate a downloadable WAV audio file from text.',
        asr: 'Speech to text (ASR)',
        asrHint: 'Uploads PCM WAV / Ogg Opus audio, up to 8 MiB and 120 seconds. Does not replace local microphone input.',
        ocr: 'Document recognition (OCR)',
        ocrHint: 'Uploads PDF, Word, PowerPoint or images, up to 100 MiB and 1,000 pages. Full results are saved as a file.',
        voice: 'Default voice',
        stella: 'Stella · Female',
        tide: 'Tide · Male',
        markdown: 'Remove Markdown before reading',
        web: 'Search and page reading',
        webHint: 'Uses the existing web_search / web_fetch tools. Open Plugin management to configure "DeepSeek Web Search & Fetch API" or "Web Search & Fetch Tools" for DeepSeek Search / Fetch.',
        webOpen: 'Open plugins',
        docs: 'Official API documentation',
        invalidEndpoint: 'Enter an HTTP(S) base URL without credentials, query parameters or a fragment.',
        invalidRef: 'Use an environment-variable name such as DEEPSEEK_API_KEY.',
        keyInvalid: 'API keys must use non-empty printable ASCII characters without spaces or newlines.',
        unavailable: 'Application API settings are unavailable. Update or restart the desktop app.',
        partial: 'The key was saved, but capability settings failed: ',
        conflict: 'Settings changed in another window. Reload before saving.',
      },
    };
    const unwrap = result => { if (!result.ok) throw new Error(result.error?.message || 'Request failed'); return result.value; };
    const FORM_FIELDS = ['baseURL', 'apiKeyEnv', 'tts', 'voice', 'filterMarkdown', 'asr', 'ocr'];

    function Settings({ remote, t, navigation, indexOnly }) {
      const [view, setView] = useState(null);
      const [form, setForm] = useState(null);
      const [key, setKey] = useState('');
      const [credential, setCredential] = useState(null);
      const [busy, setBusy] = useState(false);
      const [loadError, setLoadError] = useState('');
      const [notice, setNotice] = useState(null);
      const [invalidField, setInvalidField] = useState('');
      const [attempt, setAttempt] = useState(0);
      const [writable, setWritable] = useState(false);
      const noticeSeq = useRef(0);

      /** @param {string} message @param {string} [field] */
      const showError = (message, field = '') => {
        noticeSeq.current += 1;
        setNotice({ id: noticeSeq.current, text: message });
        setInvalidField(field);
      };

      useEffect(() => {
        if (indexOnly) return;
        let active = true;
        setBusy(true);
        Promise.resolve().then(async () => {
          const state = unwrap(await remote.settings.describe());
          const current = state.namespaces.find(item => item.ns === NS);
          if (!current) throw new Error(t('unavailable'));
          if (active) {
            setView(current);
            setForm({ ...current.value });
            setWritable(state.writable);
            setLoadError('');
            setNotice(null);
            setInvalidField('');
          }
        }).catch(err => {
          if (active) {
            const message = err instanceof Error ? err.message : String(err);
            setLoadError(message);
            showError(message);
          }
        }).finally(() => {
          if (active) setBusy(false);
        });
        return () => { active = false; };
      }, [attempt, remote, t, indexOnly]);

      useEffect(() => {
        if (!form?.apiKeyEnv || indexOnly) return;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(form.apiKeyEnv)) {
          setCredential(null);
          return;
        }
        let active = true;
        setCredential(null);
        remote.credentials.describe([form.apiKeyEnv]).then(result => {
          const values = unwrap(result);
          if (active) setCredential(values[form.apiKeyEnv]);
        }).catch(err => {
          if (active) showError(err instanceof Error ? err.message : String(err));
        });
        return () => { active = false; };
      }, [form?.apiKeyEnv, remote, indexOnly]);

      const edit = (field, value) => {
        setForm(prev => ({ ...prev, [field]: value }));
        if (invalidField === field) setInvalidField('');
      };

      const reload = () => {
        if (busy) return;
        setKey('');
        setLoadError('');
        setNotice(null);
        setInvalidField('');
        setAttempt(n => n + 1);
      };

      const discard = () => {
        if (busy || !view) return;
        setForm({ ...view.value });
        setKey('');
        setNotice(null);
        setInvalidField('');
      };

      /** @param {{ preventDefault?: () => void }} [event] */
      const save = async event => {
        event?.preventDefault?.();
        if (busy || !form || !view) return;
        let keySaved = false;
        try {
          let url;
          try { url = new URL(form.baseURL); } catch {
            showError(t('invalidEndpoint'), 'baseURL');
            return;
          }
          if (!['https:', 'http:'].includes(url.protocol) || url.username || url['pass' + 'word'] || url.search || url.hash) {
            showError(t('invalidEndpoint'), 'baseURL');
            return;
          }
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(form.apiKeyEnv)) {
            showError(t('invalidRef'), 'apiKeyEnv');
            return;
          }
          const secret = key.trim();
          if (key && !/^[\x21-\x7e]+$/.test(secret)) {
            showError(t('keyInvalid'), 'key');
            return;
          }
          setBusy(true);
          setNotice(null);
          setInvalidField('');
          // Saving the credential first never enables a tool whose key failed to store.
          if (secret) {
            unwrap(await remote.credentials.set(form.apiKeyEnv, secret));
            keySaved = true;
            setKey('');
          }
          const result = await remote.settings.update(NS, form, view.revision);
          if (!result.ok && result.error?.code === 'settings/conflict') throw new Error(t('conflict'));
          const updated = unwrap(result);
          setView(updated);
          setForm({ ...updated.value });
          if (keySaved) setCredential(previous => ({ ...previous, configured: true }));
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          showError((keySaved ? t('partial') : '') + message);
        } finally {
          setBusy(false);
        }
      };

      if (indexOnly) {
        return h('div', null, ...['title', 'endpoint', 'ref', 'key', 'tts', 'asr', 'ocr', 'voice', 'markdown', 'web'].map(k => h('p', { key: k }, t(k))));
      }

      const dirty = Boolean(view && form && (
        key.trim() !== ''
        || FORM_FIELDS.some(field => form[field] !== view.value[field])
      ));

      const switchRow = (field, label, description) => h(SettingsRow, {
        key: field,
        title: t(label),
        description: description ? t(description) : undefined,
        control: h(Switch, {
          checked: form?.[field] === true,
          disabled: busy || !writable,
          label: t(label),
          onChange: checked => edit(field, checked),
        }),
      });

      const docsLink = h('a', {
        className: 'dsh-dsapi-docs',
        href: 'https://api-docs.deepseek.com/news/news261113',
        target: '_blank',
        rel: 'noopener noreferrer',
      }, t('docs'));

      return h(SettingsPage, { className: 'dsh-dsapi' },
        notice ? h(Toast, {
          key: notice.id,
          text: notice.text,
          tone: 'error',
          holdMs: null,
          onDone: () => setNotice(null),
        }) : null,
        h(SettingsPageHeader, {
          title: t('title'),
          description: t('intro'),
          actions: form ? h(Button, {
            variant: 'ghost',
            size: 'sm',
            disabled: busy,
            onClick: reload,
          }, t('reload')) : undefined,
        }),
        !form
          ? h(SettingsGroup, null,
              h(SettingsRow, {
                title: t(busy ? 'loading' : 'unavailable'),
                description: loadError || undefined,
                control: h(Button, {
                  variant: 'outline',
                  size: 'sm',
                  loading: busy,
                  disabled: busy,
                  onClick: reload,
                }, t('reload')),
              }))
          : h('form', { className: 'dsh-dsapi-form', onSubmit: save },
              h(SettingsGroup, { title: t('groupConnection') },
                h(SettingsFieldRow, {
                  label: t('endpoint'),
                  htmlFor: 'dsapi-baseURL',
                  hint: t('endpointHint'),
                }, h(Input, {
                  id: 'dsapi-baseURL',
                  variant: 'form',
                  value: form.baseURL,
                  disabled: busy || !writable,
                  'aria-invalid': invalidField === 'baseURL' || undefined,
                  title: invalidField === 'baseURL' ? notice?.text : undefined,
                  onChange: event => edit('baseURL', event.target.value),
                })),
                h(SettingsFieldRow, {
                  label: t('ref'),
                  htmlFor: 'dsapi-apiKeyEnv',
                  hint: t('refHint'),
                }, h(Input, {
                  id: 'dsapi-apiKeyEnv',
                  variant: 'form',
                  value: form.apiKeyEnv,
                  disabled: busy || !writable,
                  'aria-invalid': invalidField === 'apiKeyEnv' || undefined,
                  title: invalidField === 'apiKeyEnv' ? notice?.text : undefined,
                  onChange: event => edit('apiKeyEnv', event.target.value),
                })),
                h(SettingsFieldRow, {
                  label: t('key'),
                  htmlFor: 'dsapi-key',
                  badge: credential
                    ? h(Tag, { tone: credential.configured ? 'success' : 'neutral' }, t(credential.configured ? 'configured' : 'missing'))
                    : undefined,
                  hint: t('keyHint'),
                }, h(Input, {
                  id: 'dsapi-key',
                  variant: 'form',
                  type: 'pass' + 'word',
                  autoComplete: 'new-' + 'pass' + 'word',
                  value: key,
                  placeholder: credential ? t(credential.configured ? 'configured' : 'missing') : '',
                  disabled: busy || !credential?.writable,
                  'aria-invalid': invalidField === 'key' || undefined,
                  title: invalidField === 'key' ? notice?.text : undefined,
                  onChange: event => {
                    setKey(event.target.value);
                    if (invalidField === 'key') setInvalidField('');
                  },
                })),
              ),
              h(SettingsGroup, { title: t('groupCapabilities'), description: docsLink },
                switchRow('tts', 'tts', 'ttsHint'),
                h(SettingsRow, {
                  title: t('voice'),
                  control: h(SettingsSelect, {
                    align: 'end',
                    value: form.voice,
                    'aria-label': t('voice'),
                    disabled: busy || !writable,
                    options: ['stella', 'tide'].map(id => ({ id, label: t(id) })),
                    onChange: value => edit('voice', value),
                  }),
                }),
                switchRow('filterMarkdown', 'markdown'),
                switchRow('asr', 'asr', 'asrHint'),
                switchRow('ocr', 'ocr', 'ocrHint'),
                h(SettingsRow, {
                  title: t('web'),
                  description: t('webHint'),
                  control: h(Button, {
                    variant: 'outline',
                    size: 'sm',
                    onClick: () => navigation.open('plugins'),
                  }, t('webOpen')),
                }),
              ),
              h(SettingsDirtyBar, {
                dirty,
                message: t('dirty'),
                discardLabel: t('discard'),
                saveLabel: t('save'),
                busy,
                disabled: !writable,
                onDiscard: discard,
                onSave: () => { void save(); },
              }),
            ),
      );
    }

    return {
      name: NS,
      inject: ['slots', 'locale', 'remote', 'remote.settings', 'remote.credentials', 'settingsNavigation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, dictionaries));
        const t = ctx.locale.bind(NS);
        ctx.effect(() => {
          const style = document.createElement('style');
          style.textContent = '.dsh-dsapi-form{display:flex;flex-direction:column;gap:22px;min-width:0}.dsh-dsapi-docs{display:inline-block;color:var(--dsw-alias-link);font-size:12px;line-height:18px;text-decoration:none;text-underline-offset:3px}.dsh-dsapi-docs:hover{text-decoration:underline}';
          document.head.appendChild(style);
          return () => style.remove();
        });
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'deepseek-apis', order: 15, label: () => t('nav'),
          inject: () => ({ remote: ctx.remote, t, navigation: ctx.settingsNavigation }),
        }, Settings));
      },
    };
  },
});
