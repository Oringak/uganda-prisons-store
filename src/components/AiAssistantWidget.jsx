import React, { useEffect, useRef, useState } from 'react';
import { Bot, MessageCircle, PhoneCall, Send, Sparkles, X } from 'lucide-react';
import { apiFetch, formatUgx } from '../utils/api';

const QUICK_PROMPTS = [
  'How does this app work?',
  'Show me real UPS furniture & sofa sets',
  'How do I pay with MTN MoMo or Airtel?',
  'Where are the 26 Prison pickup units?',
];

export default function AiAssistantWidget({ storeInfo, customer, onSelectProduct, onOpenCare }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sessionKey] = useState(() => `AI-${Date.now()}-${Math.floor(Math.random() * 9999)}`);
  const [messages, setMessages] = useState([]);
  const endRef = useRef(null);

  const support = storeInfo?.support || {};
  const aiEnabled = support.aiEnabled !== false;
  const whatsappRaw = String(support.whatsappNumber || support.phone || '256394915409').replace(/[^\d]/g, '');
  const whatsappText = encodeURIComponent(
    support.whatsappMessage || 'Hello Uganda Prisons Service Customer Care, I need assistance with UPS Market.'
  );
  const whatsappUrl = `https://wa.me/${whatsappRaw}?text=${whatsappText}`;
  const tollFree = support.tollFreeNumber || '0800100200';
  const tollFreeHref = `tel:${String(tollFree).replace(/[^\d+*#]/g, '')}`;

  useEffect(() => {
    if (messages.length === 0) {
      setMessages([
        {
          id: 'welcome',
          sender: 'ai',
          text:
            support.aiWelcome ||
            'Hello! I am the UPS Market AI Assistant. Ask me anything about Uganda Prisons Service products, UGX prices, how to order, Mobile Money payments, or our 26 Prison Pickup Units!',
          products: [],
        },
      ]);
    }
  }, [support.aiWelcome]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open]);

  function logChannelTap(channel, note) {
    fetch('/api/support/channel-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel, context_note: note }),
    }).catch(() => {});
  }

  async function askAi(questionText) {
    const q = String(questionText || input).trim();
    if (!q || sending) return;
    setInput('');
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, sender: 'user', text: q }]);
    setSending(true);
    try {
      const res = await apiFetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: q,
          session_key: sessionKey,
          customer_name: customer?.full_name || '',
          customer_phone: customer?.phone || '',
        }),
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: 'ai',
          text: res.reply,
          products: res.products || [],
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, sender: 'ai', text: `Sorry, I could not reach the server: ${err.message}`, products: [] },
      ]);
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      {/* FLOATING CUSTOMER CARE DOCK (AI + WHATSAPP + TOLL-FREE CALL) */}
      <div className="ups-floating-dock no-print">
        <a
          href={tollFreeHref}
          className="ups-dock-btn ups-dock-call"
          onClick={() => logChannelTap('toll_free_call', `Called ${tollFree}`)}
          title={`Toll-Free Call: ${tollFree}`}
        >
          <PhoneCall size={17} />
          <span>Toll-Free: {tollFree}</span>
        </a>
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noreferrer"
          className="ups-dock-btn ups-dock-wa"
          onClick={() => logChannelTap('whatsapp_care', 'Opened WhatsApp Customer Care')}
          title="WhatsApp Customer Care Chat"
        >
          <MessageCircle size={17} />
          <span>WhatsApp Care</span>
        </a>
        {aiEnabled && (
          <button
            type="button"
            className="ups-dock-btn ups-dock-ai"
            onClick={() => setOpen((v) => !v)}
            title="Ask UPS Market AI Assistant"
          >
            <Bot size={18} />
            <span>Ask UPS AI</span>
          </button>
        )}
      </div>

      {/* AI ASSISTANT CHAT DRAWER */}
      {open && (
        <div className="ups-ai-panel no-print">
          <div className="ups-ai-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={18} color="#f5cd47" />
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>UPS Market AI Assistant</div>
                <div style={{ fontSize: '0.7rem', opacity: 0.9 }}>Uganda Prisons Service Products &amp; App Guide</div>
              </div>
            </div>
            <button type="button" className="icon-btn" style={{ background: 'rgba(255,255,255,0.16)', color: '#fff' }} onClick={() => setOpen(false)}>
              <X size={16} />
            </button>
          </div>

          <div className="ups-ai-body">
            {messages.map((m) => (
              <div key={m.id} className={`ups-ai-msg ${m.sender === 'user' ? 'is-user' : 'is-ai'}`}>
                <div style={{ whiteSpace: 'pre-line', fontSize: '0.82rem', lineHeight: 1.5 }}>{m.text}</div>
                {m.products && m.products.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                    {m.products.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          if (onSelectProduct) onSelectProduct(p);
                          setOpen(false);
                        }}
                        style={{
                          display: 'flex',
                          gap: 8,
                          alignItems: 'center',
                          padding: 6,
                          borderRadius: 8,
                          border: '1px solid #e2e6ee',
                          background: '#fff',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <img src={p.image_url} alt={p.name} style={{ width: 42, height: 36, objectFit: 'cover', borderRadius: 5 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: '0.76rem', color: '#141619', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {p.name}
                          </div>
                          <div style={{ fontWeight: 800, fontSize: '0.75rem', color: '#9e1b4d' }}>
                            {formatUgx(p.price_ugx)}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {sending && <div className="ups-ai-msg is-ai" style={{ fontSize: '0.78rem' }}>Thinking...</div>}
            <div ref={endRef} />
          </div>

          {/* Quick prompts + Direct Care escalation */}
          <div style={{ padding: '6px 10px', borderTop: '1px solid #eceef2', background: '#f8f9fb', display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => askAi(qp)}
                style={{
                  fontSize: '0.7rem',
                  padding: '4px 8px',
                  borderRadius: 999,
                  border: '1px solid #d5dbe6',
                  background: '#fff',
                  cursor: 'pointer',
                  fontWeight: 700,
                }}
              >
                {qp}
              </button>
            ))}
          </div>

          <div style={{ padding: '6px 10px', background: '#fdf2f6', display: 'flex', gap: 6, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <a href={whatsappUrl} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ background: '#16a34a', color: '#fff', fontSize: '0.72rem' }} onClick={() => logChannelTap('whatsapp_care', 'From AI Drawer')}>
              <MessageCircle size={12} /> WhatsApp Care
            </a>
            <a href={tollFreeHref} className="btn btn-sm" style={{ background: '#164785', color: '#fff', fontSize: '0.72rem' }} onClick={() => logChannelTap('toll_free_call', 'From AI Drawer')}>
              <PhoneCall size={12} /> Call {tollFree}
            </a>
            {onOpenCare && (
              <button type="button" className="btn btn-outline btn-sm" style={{ fontSize: '0.72rem' }} onClick={() => { setOpen(false); onOpenCare(); }}>
                Open Ticket
              </button>
            )}
          </div>

          <form
            className="ups-ai-form"
            onSubmit={(e) => {
              e.preventDefault();
              askAi(input);
            }}
          >
            <input
              className="input"
              placeholder="Ask anything about UPS products..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={sending}>
              <Send size={14} />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
