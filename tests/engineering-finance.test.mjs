import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { build } from "esbuild";
const load = async (file) => {
  const b = await build({
    entryPoints: [file],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(b.outputFiles[0].text).toString("base64")
  );
};
const { handleEngineeringApi: engineering } = await load(
  "lib/engineering-api.ts",
);
const { handleWorkspaceApi: workspace } = await load("lib/workspace-api.ts");
const { handleFinanceApi: finance } = await load("lib/finance-api.ts");
const { handleProcessApi: processApi } = await load("lib/process-api.ts");
const { enqueueDueReminders, enqueueWeeklyProjectReminders, enviarWhatsApp, NEW_PROJECT_NOTICE, WEEKLY_PROJECT_NOTICE, processNotificationQueue, businessDate } =
  await load("lib/notification-service.ts");
const { emitirFatura, synchronizeInvoice } = await load(
  "lib/payment-gateway.ts",
);
const { handleAutomationMcp } = await load("lib/automation-api.ts");
const admin = {
  username: "admin_demo",
  sections: ["reservas", "projetos", "financeiro", "clientes"],
};
const designer = {
  username: "designer",
  sections: ["projetos"],
  role: "projetista",
};
const accounts = JSON.stringify([
  {
    username: "admin_demo",
    displayName: "Admin",
    passwordHash: "unused",
    sections: admin.sections,
  },
  {
    username: "designer",
    displayName: "Projetista",
    passwordHash: "unused",
    sections: ["projetos"],
  },
]);
const origin = "https://mega.test";
function req(area, path, method = "GET", data) {
  return new Request(origin + "/api/" + area + "/" + path, {
    method,
    headers: {
      origin,
      "x-mega-intent": area,
      "content-type": "application/json",
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}
function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  for (const f of readdirSync("drizzle")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    sqlite.exec(readFileSync("drizzle/" + f, "utf8"));
  const db = {
    sqlite,
    prepare(sql) {
      const st = sqlite.prepare(sql);
      let args = [];
      return {
        bind(...v) {
          args = v;
          return this;
        },
        async first() {
          return st.get(...args) || null;
        },
        async all() {
          return { results: st.all(...args) };
        },
        async run() {
          return st.run(...args);
        },
      };
    },
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try {
        for (const st of stmts) await st.run();
        sqlite.exec("COMMIT");
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
  const objects = new Map();
  const bucket = {
    async put(k, v) {
      objects.set(k, v);
    },
    async get(k) {
      return objects.has(k)
        ? { body: new Response(objects.get(k)).body }
        : null;
    },
    async delete(k) {
      objects.delete(k);
    },
  };
  for (const id of ["a", "b"])
    sqlite
      .prepare(
        "INSERT INTO workspace_clients (id,name,created_at,created_by,email,phone,designer_username,gateway_customer_id) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        "Cliente " + id,
        "2026-01-01",
        "admin_demo",
        id + "@test.com",
        "5599999999999",
        "designer",
        "cus_test",
      );
  sqlite
    .prepare(
      "INSERT INTO team_profiles (username,role,email,phone) VALUES ('designer','projetista','designer@test.com','5599999999999')",
    )
    .run();
  return { db, sqlite, bucket, objects };
}
async function create(
  c,
  id = "a",
  attachments = [new File(["%PDF-1.7\nattachment"], "planta.pdf")],
  expectedStatus = 201,
) {
  const form = new FormData();
  form.set("clientId", id);
  form.set("project", "Projeto arquitetônico");
  form.set("description", "Descrição completa da solicitação.");
  for (const file of attachments) form.append("attachment", file);
  const r = await engineering(
    new Request(origin + "/api/engineering/projects", {
      method: "POST",
      headers: { origin, "x-mega-intent": "engineering" },
      body: form,
    }),
    c.db,
    admin,
    accounts,
    {},
    c.bucket,
  );
  assert.equal(r.status, expectedStatus, JSON.stringify(await r.clone().json()));
  if(expectedStatus!==201)return r;
  return (await r.json()).id;
}
function invoice(c, id = "invoice", due = "2026-11-01") {
  c.sqlite
    .prepare(
      "INSERT INTO faturas (id,client_id,description,valor,vencimento,status,created_at,created_by) VALUES (?,'a','Projeto',10000,?,'pendente','2026-01-01','admin_demo')",
    )
    .run(id, due);
}
test("four-field project request saves attachment and both notices atomically; assignment isolates list/download/write", async () => {
  const c = setup();
  try {
    const id = await create(c);
    assert.equal(c.objects.size, 1);
    assert.equal(
      c.sqlite.prepare("SELECT COUNT(*) n FROM notification_outbox").get().n,
      2,
    );
    const project = c.sqlite
      .prepare("SELECT * FROM engineering_projects")
      .get();
    assert.equal(project.briefing, "Descrição completa da solicitação.");
    const file = c.sqlite.prepare("SELECT id FROM workspace_files").get().id;
    const r = await workspace(
      req("workspace", "files/" + file),
      c.db,
      c.bucket,
      designer,
    );
    assert.equal(r.status, 200);
    assert.match(await r.text(), /attachment/);
    assert.equal(
      (
        await workspace(
          req("workspace", "files/" + file, "DELETE", {}),
          c.db,
          c.bucket,
          designer,
        )
      ).status,
      403,
    );
    c.sqlite
      .prepare("UPDATE engineering_projects SET responsible='other' WHERE id=?")
      .run(id);
    assert.equal(
      (
        await workspace(
          req("workspace", "files/" + file),
          c.db,
          c.bucket,
          designer,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await (
          await engineering(
            req("engineering", "projects"),
            c.db,
            designer,
            accounts,
          )
        ).json()
      ).projects.length,
      0,
    );
    assert.equal(
      (await finance(req("finance", "admin"), c.db, designer, {})).status,
      403,
    );
  } finally {
    c.sqlite.close();
  }
});
test("invalid/absent attachment leaves no request or queued notifications", async () => {
  const c = setup();
  try {
    const form = new FormData();
    form.set("clientId", "a");
    form.set("project", "Projeto");
    form.set("description", "Descrição");
    const r = await engineering(
      new Request(origin + "/api/engineering/projects", {
        method: "POST",
        headers: { origin, "x-mega-intent": "engineering" },
        body: form,
      }),
      c.db,
      admin,
      accounts,
      {},
      c.bucket,
    );
    assert.equal(r.status, 400);
    assert.equal(
      c.sqlite.prepare("SELECT COUNT(*) n FROM engineering_projects").get().n,
      0,
    );
  } finally {
    c.sqlite.close();
  }
});
test("business-day reminders are 5/3/1 only, unique across repeated jobs and independent by channel; paid clients are excluded", async () => {
  const c = setup();
  try {
    const now = Date.parse("2026-10-28T01:00:00Z");
    assert.equal(businessDate(now), "2026-10-27");
    for (const [id, due] of [
      ["5", "2026-11-01"],
      ["3", "2026-10-30"],
      ["1", "2026-10-28"],
      ["2", "2026-10-29"],
    ])
      invoice(c, id, due);
    await enqueueDueReminders(c.db, { APP_URL: origin }, now);
    await enqueueDueReminders(c.db, { APP_URL: origin }, now);
    assert.equal(
      c.sqlite.prepare("SELECT COUNT(*) n FROM notification_outbox").get().n,
      6,
    );
    assert.equal(
      (await processNotificationQueue(c.db, {}, now)).disabled,
      true,
    );
    assert.equal(
      c.sqlite.prepare("SELECT SUM(attempts) n FROM notification_outbox").get()
        .n,
      0,
    );
    c.sqlite.prepare("UPDATE faturas SET status='pago' WHERE id='5'").run();
    const original = globalThis.fetch;
    globalThis.fetch = async () => new Response("{}", { status: 200 });
    try {
      const r = await processNotificationQueue(
        c.db,
        {
          NOTIFICATIONS_ENABLED: "true",
          EMAIL_API_TOKEN: "fake",
          EMAIL_FROM: "test@example.test",
          WHATSAPP_CONTRACT_CONFIRMED: "true",
          WHATSAPP_API_URL: "https://provider.test/send",
          WHATSAPP_API_TOKEN: "fake",
        },
        now,
      );
      assert.equal(r.cancelled, 2);
      assert.equal(r.sent, 4);
    } finally {
      globalThis.fetch = original;
    }
  } finally {
    c.sqlite.close();
  }
});
test("one delivery channel can fail without losing or repeating the successful channel", async () => {
  const c = setup();
  try {
    await create(c);
    const original = globalThis.fetch;
    let emails = 0;
    globalThis.fetch = async (url) => {
      if (String(url).includes("resend")) {
        emails++;
        return new Response("{}");
      }
      return new Response("{}", { status: 500 });
    };
    try {
      const env = {
        NOTIFICATIONS_ENABLED: "true",
        EMAIL_API_TOKEN: "fake",
        EMAIL_FROM: "test@example.test",
        WHATSAPP_CONTRACT_CONFIRMED: "true",
          WHATSAPP_API_URL: "https://provider.test/send",
        WHATSAPP_API_TOKEN: "fake",
      };
      const r = await processNotificationQueue(c.db, env);
      assert.equal(r.sent, 1);
      assert.equal(r.failed, 1);
      await processNotificationQueue(c.db, env);
      assert.equal(emails, 1);
      assert.deepEqual(
        c.sqlite
          .prepare(
            "SELECT channel,status FROM notification_outbox ORDER BY channel",
          )
          .all()
          .map((r) => ({ ...r })),
        [
          { channel: "email", status: "enviado" },
          { channel: "whatsapp", status: "pendente" },
        ],
      );
    } finally {
      globalThis.fetch = original;
    }
  } finally {
    c.sqlite.close();
  }
});
test("invoice issuance keeps one charge, reconciles ambiguous retries, stores boleto and pix, and verifies paid status", async () => {
  const c = setup();
  const original = globalThis.fetch;
  try {
    invoice(c);
    c.sqlite
      .prepare("UPDATE faturas SET status='rascunho' WHERE id='invoice'")
      .run();
    const env = { ASAAS_API_TOKEN: "fake", PAYMENTS_ENABLED: "true" };
    let posts = 0,
      remote = null;
    globalThis.fetch = async (url, options) => {
      const u = String(url);
      if (u.includes("externalReference="))
        return Response.json({ data: remote ? [remote] : [] });
      if (options.method === "POST") {
        posts++;
        remote = {
          id: "pay_1",
          externalReference: "invoice",
          customer: "cus_test",
          value: 100,
          status: "PENDING",
          bankSlipUrl: "https://asaas.test/boleto",
          invoiceUrl: "https://asaas.test/invoice",
        };
        throw new Error("response lost");
      }
      if (u.endsWith("pixQrCode")) return Response.json({ payload: "PIXCODE" });
      return Response.json({ ...remote, status: "RECEIVED" });
    };
    await assert.rejects(emitirFatura(c.db, "invoice", env));
    assert.equal(
      c.sqlite.prepare("SELECT status FROM faturas").get().status,
      "revisao",
    );
    await emitirFatura(c.db, "invoice", env);
    assert.equal(posts, 1);
    let f = c.sqlite.prepare("SELECT * FROM faturas").get();
    assert.equal(f.codigo_pix, "PIXCODE");
    assert.equal(f.status, "pendente");
    await synchronizeInvoice(c.db, "invoice", env);
    assert.equal(
      c.sqlite.prepare("SELECT status FROM faturas").get().status,
      "pago",
    );
  } finally {
    globalThis.fetch = original;
    c.sqlite.close();
  }
});
test("gateway disabled never fabricates payment links; webhook rejects unknown tokens; MCP billing is owner-only", async () => {
  const c = setup();
  try {
    invoice(c);
    await assert.rejects(emitirFatura(c.db, "invoice", {}));
    assert.equal(
      c.sqlite.prepare("SELECT link_boleto FROM faturas").get().link_boleto,
      null,
    );
    assert.equal(
      (
        await finance(
          req("finance", "webhook", "POST", { payment: { id: "pay" } }),
          c.db,
          null,
          {PAYMENTS_ENABLED:'true'},
        )
      ).status,
      401,
    );
    const call = new Request(origin + "/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "oai-authenticated-user-email": "other@test.com",
        "oai-authenticated-user-id": "other",
      },
      body: JSON.stringify({
        id: 1,
        method: "tools/call",
        params: { name: "run_daily_billing" },
      }),
    });
    assert.equal(
      (
        await (
          await handleAutomationMcp(call, c.db, {
            MEGA_AUTOMATION_EMAIL: "owner@test.com",
          })
        ).json()
      ).error.code,
      -32001,
    );
  } finally {
    c.sqlite.close();
  }
});
test("client Finance reuses the process session, ignores forged clientId and rejects revoked sessions", async () => {
  const c = setup();
  try {
    invoice(c);
    c.sqlite
      .prepare(
        "INSERT INTO faturas (id,client_id,description,valor,vencimento,status,created_at,created_by) VALUES ('other','b','Secret other client',10000,'2026-11-01','pago','2026-01-01','admin_demo')",
      )
      .run();
    c.sqlite
      .prepare(
        "INSERT INTO process_accounts (client_id,username,password_hash,initial_completed,version,updated_at,updated_by) VALUES ('a','alice','unused',1,1,'2026-01-01','admin_demo')",
      )
      .run();
    const secret = "test-finance-secret-at-least-32-characters",
      payload = Buffer.from(
        JSON.stringify({
          v: 1,
          id: "a",
          version: 1,
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      ).toString("base64url");
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = Buffer.from(
      await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode("process:" + payload),
      ),
    ).toString("base64url");
    const request = () =>
      new Request(origin + "/api/finance/client?clientId=b", {
        headers: { cookie: "__Host-mega_process=" + payload + "." + sig },
      });
    let r = await finance(request(), c.db, null, {}, secret);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).invoices.length, 1);
    c.sqlite
      .prepare("UPDATE process_accounts SET disabled=1 WHERE client_id='a'")
      .run();
    assert.equal(
      (await finance(request(), c.db, null, {}, secret)).status,
      401,
    );
  } finally {
    c.sqlite.close();
  }
});
test("process status change enqueues both channels only after the optimistic mutation succeeds", async () => {
  const c = setup();
  try {
    await create(c);
    c.sqlite
      .prepare(
        "INSERT INTO process_stages (id,title,position,updated_at,updated_by) VALUES ('s','Projeto',1,'2026-01-01','admin_demo')",
      )
      .run();
    const actor = { ...admin, sections: [...admin.sections, "processos"] };
    let r = await processApi(
      req("process-admin", "clients/a/updates", "POST", {
        stageId: "s",
        status: "em_andamento",
        version: 0,
        message: "Em análise",
      }),
      c.db,
      actor,
      "test-process-secret-with-at-least-32-characters",
    );
    assert.equal(r.status, 201);
    assert.equal(
      c.sqlite
        .prepare(
          "SELECT COUNT(*) n FROM notification_outbox WHERE event_key LIKE 'process:%'",
        )
        .get().n,
      2,
    );
    r = await processApi(
      req("process-admin", "clients/a/updates", "POST", {
        stageId: "s",
        status: "concluido",
        version: 0,
        message: "Stale edit",
      }),
      c.db,
      actor,
    );
    assert.equal(r.status, 409);
    assert.equal(
      c.sqlite
        .prepare(
          "SELECT COUNT(*) n FROM notification_outbox WHERE event_key LIKE 'process:%'",
        )
        .get().n,
      2,
    );
  } finally {
    c.sqlite.close();
  }
});

test("multiple attachments including RAR stay with one request and one pair of notifications", async () => {
  const c = setup();
  try {
    const id = await create(c, "a", [
      new File(["%PDF-1.7\nfirst"], "planta.pdf"),
      new File(["%PDF-1.7\nsecond"], "memorial.pdf"),
      new File([Buffer.from("526172211a070100", "hex")], "informacoes.rar"),
    ]);
    assert.equal(c.objects.size, 3);
    assert.equal(
      c.sqlite.prepare("SELECT COUNT(*) n FROM engineering_projects").get().n,
      1,
    );
    assert.equal(
      c.sqlite
        .prepare("SELECT COUNT(*) n FROM workspace_files WHERE project_id=?")
        .get(id).n,
      3,
    );
    assert.equal(
      c.sqlite.prepare("SELECT COUNT(*) n FROM notification_outbox").get().n,
      2,
    );
    const files = await (
      await workspace(
        req("workspace", "files?section=projetos&projectId=" + id),
        c.db,
        c.bucket,
        designer,
      )
    ).json();
    assert.equal(files.files.length, 3);
    for (const file of files.files)
      assert.equal(
        (
          await workspace(
            req("workspace", "files/" + file.id),
            c.db,
            c.bucket,
            designer,
          )
        ).status,
        200,
      );
  } finally {
    c.sqlite.close();
  }
});
test("a bad second attachment or failed second upload never leaves a partial request", async () => {
  const c = setup();
  try {
    const send = async (files) => {
      const form = new FormData();
      form.set("clientId", "a");
      form.set("project", "Projeto");
      form.set("description", "Descrição");
      for (const f of files) form.append("attachment", f);
      return engineering(
        new Request(origin + "/api/engineering/projects", {
          method: "POST",
          headers: { origin, "x-mega-intent": "engineering" },
          body: form,
        }),
        c.db,
        admin,
        accounts,
        {},
        c.bucket,
      );
    };
    let r = await send([
      new File(["%PDF-1.7\nvalid"], "a.pdf"),
      new File(["not a pdf"], "b.pdf"),
    ]);
    assert.equal(r.status, 400);
    assert.equal(c.objects.size, 0);
    let count = 0;
    const original = c.bucket.put;
    c.bucket.put = async (k, v) => {
      if (++count === 2) throw new Error("storage unavailable");
      await original(k, v);
    };
    r = await send([
      new File(["%PDF-1.7\nvalid"], "a.pdf"),
      new File(["%PDF-1.7\nvalid"], "b.pdf"),
    ]);
    assert.equal(r.status, 400);
    assert.equal(c.objects.size, 0);
    assert.equal(
      c.sqlite.prepare("SELECT COUNT(*) n FROM engineering_projects").get().n,
      0,
    );
    assert.equal(
      c.sqlite.prepare("SELECT COUNT(*) n FROM workspace_files").get().n,
      0,
    );
    assert.equal(
      c.sqlite.prepare("SELECT COUNT(*) n FROM notification_outbox").get().n,
      0,
    );
    r = await send(
      Array.from({ length: 21 }, (_, i) => new File(["text"], i + ".txt")),
    );
    assert.equal(r.status, 400);
  } finally {
    c.sqlite.close();
  }
});
test("project notices target only the designer, never the client or administrator", async () => {
  const c = setup();
  try {
    c.sqlite
      .prepare(
        "UPDATE workspace_clients SET designer_username=NULL WHERE id='a'",
      )
      .run();
    const id = await create(c);
    assert.equal(
      c.sqlite
        .prepare("SELECT responsible FROM engineering_projects WHERE id=?")
        .get(id).responsible,
      "designer",
    );
    const messages = c.sqlite
      .prepare(
        "SELECT channel,destination,message,recipient_user FROM notification_outbox ORDER BY channel",
      )
      .all();
    assert.equal(messages.length, 2);
    assert.equal(messages[0].destination, "designer@test.com");
    assert.equal(messages[1].destination, "5599999999999");
    assert.ok(messages.every((row) => row.recipient_user === "designer"));
    assert.match(messages[0].message, /Cliente a/);
    assert.match(messages[0].message, /administrador\/projetos/);
  } finally {
    c.sqlite.close();
  }
});
test("category project uploads notify the assigned designer and keep category listing", async () => {
  const c = setup();
  try {
    await create(c);
    c.sqlite.prepare("DELETE FROM notification_outbox").run();
    const form = new FormData();
    form.set("section", "projetos");
    form.set("category", "Projetos complementares");
    form.set("stage", "Arquivo Pronto");
    form.set("clientId", "a");
    form.set("title", "Projeto elétrico");
    form.set("file", new File(["%PDF-1.7\nproject"], "eletrico.pdf"));
    const r = await workspace(
      new Request(origin + "/api/workspace/files", {
        method: "POST",
        headers: { origin, "x-mega-intent": "workspace" },
        body: form,
      }),
      c.db,
      c.bucket,
      admin,
    );
    assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
    assert.equal(
      c.sqlite
        .prepare(
          "SELECT client_id FROM workspace_files WHERE client_id IS NOT NULL",
        )
        .get().client_id,
      "a",
    );
    const messages = c.sqlite
      .prepare(
        "SELECT destination FROM notification_outbox WHERE channel='email'",
      )
      .all();
    assert.equal(messages.length, 1);
    assert.equal(messages[0].destination, "designer@test.com");
    const list = await (
      await workspace(
        req("workspace", "files?section=projetos"),
        c.db,
        c.bucket,
        admin,
      )
    ).json();
    assert.equal(list.files.length, 1);
    const saved = await workspace(
      req("workspace", "clients/a", "PATCH", {
        email: "updated@test.com",
        phone: "55 (99) 99999-9999",
      }),
      c.db,
      c.bucket,
      admin,
    );
    assert.equal(saved.status, 200);
    assert.equal(
      c.sqlite.prepare("SELECT email FROM workspace_clients WHERE id='a'").get()
        .email,
      "updated@test.com",
    );
    assert.equal(
      (
        await workspace(
          req("workspace", "clients/a", "PATCH", { email: "stolen@test.com" }),
          c.db,
          c.bucket,
          designer,
        )
      ).status,
      403,
    );
  } finally {
    c.sqlite.close();
  }
});
test('without a designer the request saves without falling back to the client or administrator',async()=>{
  const c=setup();try{
    c.sqlite.prepare("DELETE FROM team_profiles").run();
    const id=await create(c);
    assert.equal(c.sqlite.prepare('SELECT responsible FROM engineering_projects WHERE id=?').get(id).responsible,'');
    assert.equal(c.sqlite.prepare('SELECT COUNT(*) n FROM notification_outbox').get().n,0);
  }finally{c.sqlite.close();}
});
test('superseded project notices addressed to clients are cancelled without delivery',async()=>{
  const c=setup();const original=globalThis.fetch;let sent=0;
  try{
    c.sqlite.prepare("INSERT INTO notification_outbox (id,event_key,channel,client_id,destination,message,created_at) VALUES ('old','request:old:client','email','a','a@test.com','obsolete','2026-01-01')").run();
    globalThis.fetch=async()=>{sent++;return Response.json({});};
    const result=await processNotificationQueue(c.db,{NOTIFICATIONS_ENABLED:'true',EMAIL_API_TOKEN:'test',EMAIL_FROM:'test@test.com'});
    assert.equal(result.cancelled,1);assert.equal(sent,0);
    assert.equal(c.sqlite.prepare("SELECT status FROM notification_outbox WHERE id='old'").get().status,'cancelado');
  }finally{globalThis.fetch=original;c.sqlite.close();}
});

test('client name editing is authorized, parametrized, audited and preserves contacts with stale-write protection',async()=>{
 const c=setup();try{
 const rename=(name,expectedName='Cliente a')=>req('workspace','clients/a','PATCH',{name,expectedName});
 assert.equal((await workspace(rename('Novo nome'),c.db,c.bucket,designer)).status,403);
 assert.equal((await workspace(rename('<script>bad</script>'),c.db,c.bucket,admin)).status,400);
 const name="João D'Ávila";const result=await workspace(rename(name),c.db,c.bucket,admin);assert.equal(result.status,200);
 const row=c.sqlite.prepare("SELECT * FROM workspace_clients WHERE id='a'").get();assert.equal(row.name,name);assert.equal(row.email,'a@test.com');assert.equal(row.phone,'5599999999999');
 assert.equal((await workspace(rename('Edição antiga'),c.db,c.bucket,admin)).status,409);
 const injection="Robert'); DROP TABLE workspace_clients; --";
 assert.equal((await workspace(rename(injection,name),c.db,c.bucket,admin)).status,200);
 assert.equal(c.sqlite.prepare('SELECT count(*) n FROM workspace_clients').get().n,2);
 assert.equal(c.sqlite.prepare("SELECT name FROM workspace_clients WHERE id='a'").get().name,injection);
 assert.equal(c.sqlite.prepare("SELECT COUNT(*) n FROM activity_logs WHERE module='Clientes' AND action='Edição'").get().n,2);
 }finally{c.sqlite.close();}
});
test('engineering requests reject active formats, mismatched contents and markup without persisting anything',async()=>{
 const c=setup();try{
 for(const file of [new File(['evil'],'bad.svg'),new File(['evil'],'bad.exe.pdf'),new File(['<html>bad</html>'],'fake.pdf'),new File(['text'],'a.txt'),new File(['x'.repeat(10*1024*1024+1)],'big.pdf')]){
  const r=await create(c,'a',[file],400);assert.equal(r.status,400);assert.equal(c.sqlite.prepare('SELECT COUNT(*) n FROM engineering_projects').get().n,0);assert.equal(c.objects.size,0);
 }
 const form=new FormData();form.set('clientId','a');form.set('project','Projeto');form.set('description','<script>alert(1)</script>');form.append('attachment',new File(['%PDF-1.7'],'a.pdf'));
 const bad=await engineering(new Request(origin+'/api/engineering/projects',{method:'POST',headers:{origin,'x-mega-intent':'engineering'},body:form}),c.db,admin,accounts,{},c.bucket);assert.equal(bad.status,400);
 }finally{c.sqlite.close();}
});
test('payment and generic WhatsApp adapters remain inactive without explicit enablement and confirmation',async()=>{
 const c=setup();const original=globalThis.fetch;let called=false;globalThis.fetch=async()=>{called=true;throw new Error('unexpected');};try{
 await assert.rejects(emitirFatura(c.db,'invoice',{ASAAS_API_TOKEN:'test'}),/gateway_desativado/);
 const r=await finance(req('finance','webhook','POST',{}),c.db,null,{ASAAS_API_TOKEN:'test',ASAAS_WEBHOOK_TOKEN:'x'.repeat(40)});assert.equal(r.status,503);
 const invalid=await finance(new Request(origin+'/api/finance/webhook',{method:'POST',headers:{'content-type':'application/json','asaas-access-token':'wrong'},body:'{}'}),c.db,null,{PAYMENTS_ENABLED:'true',ASAAS_WEBHOOK_TOKEN:'x'.repeat(40)});assert.equal(invalid.status,401);assert.equal(called,false);
 }finally{globalThis.fetch=original;c.sqlite.close();}
});


test('weekly project reminders use local Mondays, skip disabled/completed/engineering/deleted/unassigned projects and deduplicate', async () => {
 const c=setup();
 try {
  const active=await create(c);
  const completed=await create(c);
  const measurement=await create(c);
  const deleted=await create(c,'b');
  const unassigned=await create(c);
  c.sqlite.prepare("UPDATE engineering_projects SET status='concluido' WHERE id=?").run(completed);
  c.sqlite.prepare("UPDATE engineering_projects SET module='engenharia' WHERE id=?").run(measurement);
  c.sqlite.prepare("UPDATE engineering_projects SET responsible='' WHERE id=?").run(unassigned);
  c.sqlite.prepare("UPDATE workspace_clients SET deleted_at='2026-01-01' WHERE id='b'").run();
  c.sqlite.prepare('DELETE FROM notification_outbox').run();
  const monday=Date.parse('2026-11-09T12:00:00Z');
  await enqueueWeeklyProjectReminders(c.db,{},monday);
  await enqueueWeeklyProjectReminders(c.db,{NOTIFICATIONS_ENABLED:'true'},Date.parse('2026-11-09T01:00:00Z')); // Sunday in Brazil
  assert.equal(c.sqlite.prepare('SELECT count(*) n FROM notification_outbox').get().n,0);
  await enqueueWeeklyProjectReminders(c.db,{NOTIFICATIONS_ENABLED:'true'},monday);
  await enqueueWeeklyProjectReminders(c.db,{NOTIFICATIONS_ENABLED:'true'},monday);
  const rows=c.sqlite.prepare('SELECT * FROM notification_outbox').all();
  assert.equal(rows.length,1);assert.equal(rows[0].project_id,active);
  assert.equal(rows[0].recipient_user,'designer');assert.equal(rows[0].channel,'whatsapp');
  assert.equal(rows[0].expires_on,'2026-11-09');assert.equal(rows[0].message,WEEKLY_PROJECT_NOTICE);
  await enqueueWeeklyProjectReminders(c.db,{NOTIFICATIONS_ENABLED:'true'},Date.parse('2026-11-16T12:00:00Z'));
  assert.equal(c.sqlite.prepare('SELECT count(*) n FROM notification_outbox').get().n,2);
 }finally{c.sqlite.close();}
});

test('weekly reminders recheck completion, assignment, contact and expiry before delivery',async()=>{
 const original=globalThis.fetch;let sent=0;
 globalThis.fetch=async()=>{sent++;return Response.json({});};
 try{
  for(const change of ['complete','reassign','phone','expired']){
   const c=setup();try{
    const id=await create(c);c.sqlite.prepare('DELETE FROM notification_outbox').run();
    const monday=Date.parse('2026-11-09T12:00:00Z');
    await enqueueWeeklyProjectReminders(c.db,{NOTIFICATIONS_ENABLED:'true'},monday);
    if(change==='complete')c.sqlite.prepare("UPDATE engineering_projects SET status='concluido' WHERE id=?").run(id);
    if(change==='reassign')c.sqlite.prepare("UPDATE engineering_projects SET responsible='other' WHERE id=?").run(id);
    if(change==='phone')c.sqlite.prepare("UPDATE team_profiles SET phone='5511999999999'").run();
    const r=await processNotificationQueue(c.db,{NOTIFICATIONS_ENABLED:'true'},change==='expired'?monday+86400000:monday);
    assert.equal(r.cancelled,1,change);
   }finally{c.sqlite.close();}
  }
  assert.equal(sent,0);
 }finally{globalThis.fetch=original;}
});

test('Meta uses distinct static approved templates, and generic delivery uses the fixed new-project message',async()=>{
 const original=globalThis.fetch;const calls=[];
 globalThis.fetch=async(_url,init)=>{calls.push(JSON.parse(init.body));return Response.json({});};
 const env={WHATSAPP_MODE:'meta',WHATSAPP_API_URL:'https://provider.test/messages',WHATSAPP_API_TOKEN:'test',WHATSAPP_NEW_PROJECT_TEMPLATE:'nova_solicitacao',WHATSAPP_WEEKLY_PROJECT_TEMPLATE:'projeto_pendente'};
 try{
  await enviarWhatsApp('5599999999999',NEW_PROJECT_NOTICE,env,'new_project');
  await enviarWhatsApp('5599999999999',WEEKLY_PROJECT_NOTICE,env,'weekly_project');
  assert.deepEqual(calls.map(x=>x.template),[
   {name:'nova_solicitacao',language:{code:'pt_BR'}},
   {name:'projeto_pendente',language:{code:'pt_BR'}}
  ]);
  await assert.rejects(enviarWhatsApp('5599999999999',NEW_PROJECT_NOTICE,{...env,WHATSAPP_NEW_PROJECT_TEMPLATE:''},'new_project'),/template_nao_configurado/);
  assert.equal(calls.length,2);
  const c=setup();try{
   await create(c);
   c.sqlite.prepare("DELETE FROM notification_outbox WHERE channel='email'").run();
   const r=await processNotificationQueue(c.db,{...env,NOTIFICATIONS_ENABLED:'true',WHATSAPP_MODE:'generic',WHATSAPP_CONTRACT_CONFIRMED:'true'});
   assert.equal(r.sent,1);assert.equal(calls[2].message,NEW_PROJECT_NOTICE);
  }finally{c.sqlite.close();}
 }finally{globalThis.fetch=original;}
});
