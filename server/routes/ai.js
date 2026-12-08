const express = require('express');
const { query, run, getSettingsMap } = require('../db');
const { UGANDA_PRISON_UNITS } = require('../data/prisonUnits');
const { optionalCustomer, requireAdmin, requireRoles } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');

const publicAiRouter = express.Router();
const adminAiRouter = express.Router();

function formatUgx(n) {
  return `UGX ${Number(n || 0).toLocaleString('en-UG')}`;
}

function buildSmartReply({ question, products, settings }) {
  const q = String(question || '').toLowerCase().trim();
  const whatsapp = settings.whatsapp_care_number || '+256394715409';
  const tollFree = settings.toll_free_number || '0800100200';
  const bulkQty = Number(settings.bulk_min_qty || 5);
  const bulkUgx = Number(settings.bulk_min_ugx || 1000000);

  // Match relevant live products from MySQL catalog
  const tokens = q.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const scored = products
    .map((p) => {
      const hay = `${p.name} ${p.category} ${p.description} ${p.specifications || ''} ${p.sku}`.toLowerCase();
      let score = 0;
      for (const tk of tokens) {
        if (hay.includes(tk)) score += 2;
        if (p.name.toLowerCase().includes(tk)) score += 3;
      }
      if (/bed|sofa|chair|table|desk|door|stool|furniture|wood|mahogany|mvule/.test(q) && p.category === 'Furniture') score += 2;
      if (/shoe|sandal|leather|boot|stepper|footwear/.test(q) && p.category === 'Leather Footwear') score += 2;
      if (/seed|maize|soya|bean|farm|agri/.test(q) && p.category === 'Agricultural Seeds') score += 2;
      if (/cow|bull|livestock|craft|basket|bag|vase/.test(q) && p.category === 'Other') score += 2;
      return { product: p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.product);

  const lines = [];

  if (/how.*(work|use|order|buy|shop|purchase|checkout)|guide|help me/.test(q)) {
    lines.push(
      'Here is how **UPS Market (Uganda Prisons Service Official Store)** works in 4 simple steps:',
      '1. **Browse or Search Products:** Tap any Furniture, Leather Footwear, Certified Seeds, Crafts, or Livestock item to see full details, stock & UGX price.',
      '2. **Add to Cart & Checkout:** Tap **Add to Cart** (or **Buy Now**), enter your Name, Phone Number, and District.',
      `3. **Choose Delivery or Pickup:** Orders of **${bulkQty}+ units** or **${formatUgx(bulkUgx)}+** qualify for **FREE Nationwide Door Delivery (UGX 0)**! Smaller orders are collected free at any of our **26 Uganda Prisons Pickup Units** across Uganda.`,
      '4. **Pay & Get Official PDF Receipt:** Pay securely via **MTN Mobile Money**, **Airtel Money**, **Visa/Mastercard**, **Bank Transfer**, or **Cash on Delivery**. Once verified, your **Official PAID PDF Receipt** is generated instantly for download & printing!'
    );
  } else if (/pay|mtn|momo|airtel|bank|visa|card|receipt|cash/.test(q)) {
    lines.push(
      '**Accepted Payment Methods on UPS Market (All in UGX):**',
      '• **MTN Mobile Money (MoMo):** Enter your MTN number at checkout and approve the PIN prompt on your phone.',
      '• **Airtel Money:** Enter your Airtel number and confirm the payment approval prompt.',
      '• **Visa / Mastercard:** Secure encrypted card checkout.',
      `• **Official UPS Bank Account:** ${settings.bank_name || 'Stanbic Bank Uganda'} — Account **${settings.bank_account_number || '9030011224508'}** (${settings.bank_account_name || 'Uganda Prisons Service Industries'}).`,
      '• **Cash / Pay on Delivery:** Available for verified orders.',
      'Immediately after payment is verified, your official downloadable **PDF Receipt (`RCP-...`)** is issued automatically and saved under **My Account → Orders**.'
    );
  } else if (/deliver|pickup|pick up|unit|station|location|district|where|luzira|gulu|mbarara|jinja|mbale|lira|arua/.test(q)) {
    const matchedUnits = UGANDA_PRISON_UNITS.filter(
      (u) => q.includes(u.district.toLowerCase()) || q.includes(u.name.toLowerCase()) || q.includes(u.region.toLowerCase())
    ).slice(0, 5);
    lines.push(
      `**Delivery & 26 Uganda Prisons Pickup Units:**`,
      `• **FREE Bulk Door Delivery (UGX 0):** Automatically unlocked when your order is **${bulkQty}+ units** or **${formatUgx(bulkUgx)}+** anywhere in Uganda.`,
      '• **Prison Unit Pickup:** Collect your order from your nearest Uganda Prisons unit across Central, Eastern, Northern & Western Uganda.'
    );
    if (matchedUnits.length > 0) {
      lines.push('Matching pickup stations near you:');
      matchedUnits.forEach((u) => lines.push(`  – **${u.name}** (${u.district}, ${u.region} Region)`));
    }
  } else if (/contact|whatsapp|call|toll|phone|support|complain|care|agent/.test(q)) {
    lines.push(
      '**Uganda Prisons Service Customer Care:**',
      `• **Toll-Free Call:** ${tollFree}`,
      `• **WhatsApp Customer Care Chat:** ${whatsapp}`,
      `• **Email:** ${settings.support_email || 'sales@prisons.go.ug'}`,
      'You can also tap the green **WhatsApp Chat** button, the **Toll-Free Call** button, or **Help → Customer Care & Complaints Desk** right inside the app!'
    );
  } else if (/price|cost|how much|cheap|expensive|list|catalog|what do you sell|products/.test(q) && scored.length === 0) {
    const cats = [...new Set(products.map((p) => p.category))];
    lines.push(
      `We currently have **${products.length} official Uganda Prisons Service products** across: **${cats.join(', ')}**.`,
      'Here are some popular items available right now:'
    );
    products.slice(0, 5).forEach((p) => {
      lines.push(`• **${p.name}** — **${formatUgx(p.price_ugx)}** (${p.stock_qty} in stock)`);
    });
    lines.push('Tap **Price Chartlist** in the top menu to view the full official price list, or ask me about any specific item!');
  } else if (scored.length > 0) {
    lines.push(`Here is what we have available from **Uganda Prisons Service Industries** matching your request:`);
    scored.forEach((p) => {
      lines.push(
        `• **${p.name}** (${p.category}) — **${formatUgx(p.price_ugx)}** per ${p.unit_label} | Stock: **${p.stock_qty > 0 ? `${p.stock_qty} available` : 'Out of stock'}**`
      );
    });
    lines.push('Tap any product card below to open it, view full specifications, or add it directly to your cart!');
  } else {
    lines.push(
      `Welcome to **Uganda Prisons Service Products Store (UPS Market)**! We currently offer **${products.length} genuine products** handcrafted and produced across Uganda Prisons workshops and farms — including **Mahogany & Mvule Furniture (Beds, Sofa Sets, Office Desks, Chairs, Doors, Tables), Genuine Leather Shoes & Sandals, Certified Hybrid Maize & Soya Seeds, Handwoven Crafts, and Farm Livestock**.`,
      `Ask me things like:\n• *"Show me wooden beds and sofa sets"*\n• *"How do I order and pay with MTN MoMo?"*\n• *"Which prison pickup units are in Gulu or Kampala?"*\n• *"How do I get Free Bulk Delivery?"*`,
      `Need a live human agent? Tap **WhatsApp Chat** (${whatsapp}) or **Toll-Free Call** (${tollFree})!`
    );
  }

  if (settings.ai_custom_knowledge && String(settings.ai_custom_knowledge).trim()) {
    lines.push(`\n_${String(settings.ai_custom_knowledge).trim()}_`);
  }

  return { reply: lines.join('\n'), matchedProducts: scored };
}

publicAiRouter.post('/chat', optionalCustomer, async (req, res) => {
  try {
    const { message, session_key = '', customer_name = '', customer_phone = '' } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Please type a question for the UPS AI Assistant.' });
    }

    const [products, settings] = await Promise.all([
      query('SELECT id, sku, name, category, description, specifications, price_ugx, unit_label, stock_qty, image_url FROM products WHERE active = 1 ORDER BY featured DESC, id ASC'),
      getSettingsMap(),
    ]);

    const { reply, matchedProducts } = buildSmartReply({ question: message, products, settings });

    await run(
      `INSERT INTO ai_chat_logs (session_key, customer_name, customer_phone, user_message, ai_reply, matched_products_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        String(session_key).slice(0, 110),
        req.customer?.full_name || String(customer_name || 'Guest Shopper').slice(0, 180),
        req.customer?.phone || String(customer_phone || '').slice(0, 50),
        String(message).trim(),
        reply,
        JSON.stringify(matchedProducts.map((p) => ({ id: p.id, name: p.name, price_ugx: p.price_ugx }))),
        new Date().toISOString(),
      ]
    ).catch(() => {});

    await logActivity({
      req,
      actorType: req.customer ? 'customer' : 'guest',
      actorId: req.customer?.id || null,
      actorName: req.customer?.full_name || customer_name || 'Guest Shopper',
      actorContact: req.customer?.phone || customer_phone || '',
      category: 'ai',
      actionType: 'AI_QUESTION_ASKED',
      summary: `${req.customer?.full_name || customer_name || 'Guest Shopper'} asked AI Assistant: "${String(message).trim().slice(0, 140)}"`,
    });

    res.json({
      reply,
      products: matchedProducts,
      care: {
        whatsapp: settings.whatsapp_care_number || '+256394715409',
        tollFree: settings.toll_free_number || '0800100200',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin AI Chat Logs & Care Channel Analytics
adminAiRouter.use(requireAdmin, requireRoles('customer_care_admin'));

adminAiRouter.get('/logs', async (req, res) => {
  try {
    const [logs, channelLogs] = await Promise.all([
      query('SELECT * FROM ai_chat_logs ORDER BY id DESC LIMIT 60'),
      query('SELECT * FROM care_channel_logs ORDER BY id DESC LIMIT 60'),
    ]);
    await logActivity({
      req,
      actorType: req.customer ? 'customer' : 'guest',
      actorId: req.customer?.id || null,
      actorName: req.customer?.full_name || customer_name || 'Guest Shopper',
      actorContact: req.customer?.phone || customer_phone || '',
      category: 'ai',
      actionType: 'AI_QUESTION_ASKED',
      summary: `${req.customer?.full_name || customer_name || 'Guest Shopper'} asked AI Assistant: "${String(message).trim().slice(0, 140)}"`,
    });

    res.json({ logs, channelLogs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { publicAiRouter, adminAiRouter };
