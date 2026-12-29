import { connectedOwners, handleRadar, runRadar } from './finance-radar-api.mjs';
import { handleFinance } from './finance-api.mjs';
import { handleCreditCard } from './credit-card-api.mjs';
import { handleMonthlyExpenses } from './monthly-expenses-api.mjs';
import { handleReminders } from './reminders-api.mjs';
import { handleMarket } from './market-api.mjs';
import { handleFinanceIncome, handleFinanceCurrentPrice, handleFinanceMinimumPrice } from './finance-income-api.mjs';
import { handleAdminAuthentication, requireAdminSession } from './admin-auth.mjs';

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "no-store"
    }
  });
}

function xmlResponse(xmlText, status = 200) {
  return new Response(xmlText, {
    status,
    headers: {
      "Content-Type": "application/xml; charset=UTF-8",
      "Cache-Control": "no-store, no-cache, must-revalidate"
    }
  });
}

function textResponse(message, status = 200) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=UTF-8",
      "Cache-Control": "no-store, no-cache, must-revalidate"
    }
  });
}

function isValidXmlPayload(xmlText) {
  return Boolean(xmlText.trim()) && xmlText.includes("<?xml") && xmlText.includes("<siteData>");
}

async function handleGetContent(env) {
  const database = env.CONTENT_DB;

  if (!database) {
    return textResponse("Binding CONTENT_DB nao configurado no Cloudflare Workers.", 503);
  }

  const result = await database
    .prepare(
      `SELECT xml_content
       FROM site_content
       WHERE id = 1
       LIMIT 1`
    )
    .first();

  if (!result || !result.xml_content) {
    return textResponse("Content XML not found.", 404);
  }

  return xmlResponse(result.xml_content);
}

async function handlePostContent(request, env) {
  const database = env.CONTENT_DB;

  if (!database) {
    return jsonResponse(
      { error: "Binding CONTENT_DB nao configurado no Cloudflare Workers." },
      503
    );
  }

  if (!await requireAdminSession(request, env)) {
    return jsonResponse({ error: "Sessao administrativa invalida." }, 401);
  }

  const xmlText = await request.text();
  if (!isValidXmlPayload(xmlText)) {
    return jsonResponse({ error: "Formato de XML invalido." }, 400);
  }

  const currentContent = await database
    .prepare(
      `SELECT id, xml_content
       FROM site_content
       WHERE id = 1
       LIMIT 1`
    )
    .first();

  const timestamp = new Date().toISOString();

  if (currentContent && currentContent.xml_content) {
    await database
      .prepare(
        `INSERT INTO site_content_backups (content_id, xml_content, created_at)
         VALUES (?1, ?2, ?3)`
      )
      .bind(currentContent.id, currentContent.xml_content, timestamp)
      .run();

    await database
      .prepare(
        `UPDATE site_content
         SET xml_content = ?1, updated_at = ?2
         WHERE id = 1`
      )
      .bind(xmlText, timestamp)
      .run();
  } else {
    await database
      .prepare(
        `INSERT INTO site_content (id, xml_content, updated_at)
         VALUES (1, ?1, ?2)`
      )
      .bind(xmlText, timestamp)
      .run();
  }

  return jsonResponse({
    ok: true,
    message: "XML publicado no D1 com backup automatico criado."
  });
}

async function handleGetLatestBackup(request, env) {
  const database = env.CONTENT_DB;

  if (!database) {
    return jsonResponse(
      { error: "Binding CONTENT_DB nao configurado no Cloudflare Workers." },
      503
    );
  }

  if (!await requireAdminSession(request, env)) {
    return jsonResponse({ error: "Sessao administrativa invalida." }, 401);
  }

  const latestBackup = await database
    .prepare(
      `SELECT id, content_id, xml_content, created_at
       FROM site_content_backups
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .first();

  if (!latestBackup || !latestBackup.xml_content) {
    return jsonResponse({ error: "Nenhum backup publicado foi encontrado." }, 404);
  }

  return xmlResponse(latestBackup.xml_content);
}


export default {
  async scheduled(event, env) {
    if (env.BRAPI_TOKEN || env.FINTAY_API_KEY || connectedOwners(env).length) await runRadar(env);
  },
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/admin/finance/radar") return handleRadar(request, env);

    if (url.pathname === "/api/admin/finance") {
      return handleFinance(request, env);
    }

    if (url.pathname === "/api/admin/finance/income") {
      return handleFinanceIncome(request, env);
    }

    if (url.pathname === "/api/admin/finance/minimum-price") {
      return handleFinanceMinimumPrice(request, env);
    }

    if (url.pathname === "/api/admin/finance/current-price") {
      return handleFinanceCurrentPrice(request, env);
    }

    if (url.pathname === "/api/admin/credit-card") {
      return handleCreditCard(request, env);
    }

    if (url.pathname === "/api/admin/monthly-expenses") {
      return handleMonthlyExpenses(request, env);
    }

    if (url.pathname === "/api/admin/reminders") {
      return handleReminders(request, env);
    }

    if (url.pathname === "/api/admin/market") {
      return handleMarket(request, env);
    }

    if (url.pathname === "/api/content" && request.method === "GET") {
      return handleGetContent(env);
    }

    if (url.pathname === "/api/admin/content" && request.method === "POST") {
      return handlePostContent(request, env);
    }

    if (url.pathname === "/api/admin/latest-backup" && request.method === "GET") {
      return handleGetLatestBackup(request, env);
    }

    if (url.pathname.startsWith("/api/admin/auth/") && ["GET", "POST"].includes(request.method)) {
      return handleAdminAuthentication(request, env, url.pathname);
    }

    return env.ASSETS.fetch(request);
  }
};
