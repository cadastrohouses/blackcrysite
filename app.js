// ============================================================
// app.js — HOUSE BLACK CRY (v4)
// ============================================================
// Ponto de entrada. Só roda após o DOM estar pronto. Init do
// Firebase com timeout de segurança (ver firebase.js) — nunca
// fica em loading infinito.
//
// Sistema de avatares: NÃO há upload de imagem em nenhum lugar
// do app. O usuário escolhe um avatar de uma lista fixa (ver
// AVATARS abaixo, com opções femininas e masculinas), com filtro
// por gênero. Apenas o id ("avatar1", "avatar2"...) é salvo no
// Firestore, em users/{uid}.avatar.
//
// Sistema de XP e nível:
//   +5   XP  por mensagem de texto no chat
//   +15  XP  por check-in diário de humor (1x por dia)
//   Nível = 1 a cada 100 XP acumulados (sobe automaticamente).
//   Rank (E/D/C/B/A/S) segue os limiares de RANKS e define a
//   cor da aura/glow ao redor do avatar em todo o app.
// ============================================================

import {
  initFirebase,
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  addDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  increment
} from "./firebase.js";

const XP_MESSAGE = 5;
const XP_CHECKIN = 15;
const XP_PER_LEVEL = 100;

// Limites de XP para cada rank (define a cor da aura)
const RANKS = [
  { rank: "E", min: 0 },
  { rank: "D", min: 50 },
  { rank: "C", min: 150 },
  { rank: "B", min: 300 },
  { rank: "A", min: 500 },
  { rank: "S", min: 800 }
];

// ------------------------------------------------------------
// LISTA DE AVATARES PRONTOS (estilo anime/RPG, fem. e masc.)
// Nada de upload: são imagens geradas por seed fixo, o usuário
// só escolhe uma entre estas opções. O que é salvo no Firestore
// é sempre o "id" (ex: "avatar1"), nunca uma URL de arquivo do
// usuário.
// ------------------------------------------------------------
const AVATARS = [
  { id: "avatar1", seed: "Aria", gender: "f" },
  { id: "avatar2", seed: "Luna", gender: "f" },
  { id: "avatar3", seed: "Sakura", gender: "f" },
  { id: "avatar4", seed: "Mika", gender: "f" },
  { id: "avatar5", seed: "Yuki", gender: "f" },
  { id: "avatar6", seed: "Suzu", gender: "f" },
  { id: "avatar7", seed: "Rin", gender: "f" },
  { id: "avatar8", seed: "Nyx", gender: "f" },
  { id: "avatar9", seed: "Hana", gender: "f" },
  { id: "avatar10", seed: "Emi", gender: "f" },
  { id: "avatar11", seed: "Kira", gender: "f" },
  { id: "avatar12", seed: "Alya", gender: "f" },
  { id: "avatar13", seed: "Kaito", gender: "m" },
  { id: "avatar14", seed: "Ryo", gender: "m" },
  { id: "avatar15", seed: "Hiro", gender: "m" },
  { id: "avatar16", seed: "Zenith", gender: "m" },
  { id: "avatar17", seed: "Kuro", gender: "m" },
  { id: "avatar18", seed: "Raiden", gender: "m" },
  { id: "avatar19", seed: "Akira", gender: "m" },
  { id: "avatar20", seed: "Void", gender: "m" },
  { id: "avatar21", seed: "Ken", gender: "m" },
  { id: "avatar22", seed: "Taro", gender: "m" },
  { id: "avatar23", seed: "Ryuu", gender: "m" },
  { id: "avatar24", seed: "Sho", gender: "m" }
];
const DEFAULT_AVATAR_ID = AVATARS[0].id;

function avatarUrlFromId(avatarId) {
  const found = AVATARS.find((a) => a.id === avatarId);
  const seed = found ? found.seed : AVATARS[0].seed;
  return `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(seed)}&backgroundType=gradientLinear`;
}

document.addEventListener("DOMContentLoaded", () => {
  main().catch((err) => {
    console.error("Erro fatal não tratado:", err);
    showError("Erro inesperado ao iniciar o app: " + err.message);
  });
});

async function main() {
  const loadingScreen = document.getElementById("loading-screen");
  const errorScreen = document.getElementById("error-screen");
  const nicknameScreen = document.getElementById("nickname-screen");
  const appEl = document.getElementById("app");
  const retryBtn = document.getElementById("retry-btn");
  const nicknameForm = document.getElementById("form-nickname");
  const nicknameFeedback = document.getElementById("nickname-feedback");

  retryBtn.addEventListener("click", () => window.location.reload());

  // Monta o seletor de avatares da tela de criação de personagem
  const nickPicker = createAvatarPicker(
    document.getElementById("nick-avatar-grid"),
    document.getElementById("nick-avatar-filter"),
    DEFAULT_AVATAR_ID
  );

  let ctx;
  try {
    ctx = await initFirebase();
  } catch (err) {
    console.error("Falha ao iniciar Firebase:", err);
    loadingScreen.classList.add("hidden");
    showError(err.message || "Não foi possível conectar ao Firebase.");
    return;
  }

  const { db, user } = ctx;
  const uid = user.uid;
  const userRef = doc(db, "users", uid);

  loadingScreen.classList.add("hidden");
  errorScreen.classList.add("hidden");

  // Verifica se já existe apelido salvo (visita anterior neste navegador).
  let existingData = null;
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) existingData = snap.data();
  } catch (err) {
    console.error("Erro ao verificar perfil existente:", err);
    // mesmo se falhar, não trava: segue para a tela de criação de personagem
  }

  if (existingData && existingData.apelido) {
    enterApp();
  } else {
    nicknameScreen.classList.remove("hidden");
  }

  nicknameForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = nicknameForm.querySelector("button[type=submit]");
    const nick = document.getElementById("nick-input").value.trim();
    const bio = document.getElementById("nick-bio").value.trim();
    if (!nick) return;

    setBtnLoading(submitBtn, true);
    nicknameFeedback.textContent = "";
    nicknameFeedback.className = "feedback";

    try {
      await setDoc(userRef, {
        apelido: nick,
        bio: bio || existingData?.bio || "",
        avatar: nickPicker.getSelected(),
        xp: existingData?.xp || 0,
        rank: existingData?.rank || "E",
        emocional: existingData?.emocional || "calmo",
        lastCheckinDate: existingData?.lastCheckinDate || ""
      }, { merge: true });

      nicknameScreen.classList.add("hidden");
      enterApp();
    } catch (err) {
      console.error("Erro ao entrar na House:", err);
      nicknameFeedback.textContent = "❌ Erro ao salvar: " + err.message;
      nicknameFeedback.classList.add("err");
    } finally {
      setBtnLoading(submitBtn, false);
    }
  });

  function enterApp() {
    appEl.classList.remove("hidden");
    setupTabs();
    setupPerfil(db, uid);
    setupChat(db, uid);
    setupRanking(db);
  }
}

function showError(msg) {
  const errorScreen = document.getElementById("error-screen");
  document.getElementById("error-text").textContent = msg;
  document.getElementById("loading-screen").classList.add("hidden");
  errorScreen.classList.remove("hidden");
}

// ============================================================
// AVATAR PICKER (grid + filtro de gênero, sem input de arquivo)
// ============================================================
function renderAvatarGrid(container, selectedId, onSelect, genderFilter) {
  container.innerHTML = "";
  const list = genderFilter && genderFilter !== "all"
    ? AVATARS.filter((a) => a.gender === genderFilter)
    : AVATARS;

  list.forEach((avatar) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "avatar-option" + (avatar.id === selectedId ? " selected" : "");
    btn.dataset.avatarId = avatar.id;
    btn.innerHTML = `<img src="${avatarUrlFromId(avatar.id)}" alt="Avatar ${avatar.id}" />`;
    btn.addEventListener("click", () => {
      container.querySelectorAll(".avatar-option").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      onSelect(avatar.id);
    });
    container.appendChild(btn);
  });
}

/**
 * Cria um seletor de avatar completo (grid + filtro Todos/Feminino/Masculino).
 * Retorna { getSelected, setSelected } para ler/definir o avatar escolhido.
 */
function createAvatarPicker(gridEl, filterEl, initialId) {
  let selected = initialId;
  let currentFilter = "all";

  function draw() {
    renderAvatarGrid(gridEl, selected, (id) => { selected = id; }, currentFilter);
  }

  if (filterEl) {
    filterEl.querySelectorAll(".avatar-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        filterEl.querySelectorAll(".avatar-filter-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        currentFilter = btn.dataset.gender;
        draw();
      });
    });
  }

  draw();

  return {
    getSelected: () => selected,
    setSelected: (id) => { selected = id; draw(); }
  };
}

// ============================================================
// TABS
// ============================================================
function setupTabs() {
  const buttons = document.querySelectorAll(".tab-btn");
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      buttons.forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    });
  });
}

// ============================================================
// PERFIL (dados, avatar, XP/nível/rank/aura, check-in diário)
// ============================================================
function setupPerfil(db, uid) {
  const userRef = doc(db, "users", uid);
  const form = document.getElementById("form-perfil");
  const feedback = document.getElementById("perfil-feedback");
  const submitBtn = form.querySelector("button[type=submit]");
  const moodButtons = document.querySelectorAll(".mood-btn");
  const checkinFeedback = document.getElementById("checkin-feedback");

  let currentData = {};
  let editPicker = null;

  onSnapshot(userRef, (snap) => {
    if (!snap.exists()) return;
    const d = snap.data();
    currentData = d;
    const xp = d.xp || 0;

    setText("p-nome", d.apelido || "—");
    setText("p-level", "Nível " + levelFromXp(xp));
    setText("p-bio-display", d.bio || "Nenhuma bio ainda.");
    setText("p-xp", xp);

    const avatarId = d.avatar || DEFAULT_AVATAR_ID;
    document.getElementById("p-avatar").src = avatarUrlFromId(avatarId);
    document.getElementById("p-avatar-wrap").className = "avatar-wrap " + auraClass(xp);

    updateRankUI(xp);

    if (document.activeElement.id !== "p-edit-apelido") {
      document.getElementById("p-edit-apelido").value = d.apelido || "";
    }
    if (document.activeElement.id !== "p-edit-bio") {
      document.getElementById("p-edit-bio").value = d.bio || "";
    }

    // Só cria o seletor de avatar na primeira carga, pra não
    // atrapalhar o usuário enquanto ele está escolhendo outro.
    if (!editPicker) {
      editPicker = createAvatarPicker(
        document.getElementById("p-edit-avatar-grid"),
        document.getElementById("p-edit-avatar-filter"),
        avatarId
      );
    }

    updateMoodUI(d.emocional, d.lastCheckinDate);
  }, (err) => {
    console.error("Erro ao ouvir perfil:", err);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    setBtnLoading(submitBtn, true);
    feedback.textContent = "";
    feedback.className = "feedback";

    try {
      await updateDoc(userRef, {
        apelido: val("p-edit-apelido"),
        bio: val("p-edit-bio"),
        avatar: editPicker ? editPicker.getSelected() : DEFAULT_AVATAR_ID
      });
      feedback.textContent = "✅ Perfil atualizado!";
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao atualizar perfil:", err);
      feedback.textContent = "❌ Erro ao atualizar: " + err.message;
      feedback.classList.add("err");
    } finally {
      setBtnLoading(submitBtn, false);
    }
  });

  // Check-in diário de humor
  moodButtons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const today = todayString();
      if (currentData.lastCheckinDate === today) return;

      moodButtons.forEach((b) => (b.disabled = true));
      checkinFeedback.textContent = "";
      checkinFeedback.className = "feedback";

      try {
        await updateDoc(userRef, {
          emocional: btn.dataset.mood,
          lastCheckinDate: today,
          xp: increment(XP_CHECKIN)
        });
        checkinFeedback.textContent = `✅ Check-in feito! +${XP_CHECKIN} XP`;
        checkinFeedback.classList.add("ok");
      } catch (err) {
        console.error("Erro no check-in:", err);
        checkinFeedback.textContent = "❌ Erro ao registrar: " + err.message;
        checkinFeedback.classList.add("err");
        moodButtons.forEach((b) => (b.disabled = false));
      }
    });
  });

  function updateMoodUI(currentMood, lastCheckinDate) {
    const today = todayString();
    const alreadyDone = lastCheckinDate === today;

    moodButtons.forEach((b) => {
      b.classList.toggle("selected", b.dataset.mood === currentMood);
      b.disabled = alreadyDone;
    });

    if (alreadyDone) {
      checkinFeedback.textContent = "Você já fez check-in hoje. Volte amanhã!";
      checkinFeedback.className = "feedback info";
    } else if (checkinFeedback.classList.contains("info")) {
      checkinFeedback.textContent = "";
      checkinFeedback.className = "feedback";
    }
  }
}

// ============================================================
// CHAT GLOBAL (texto, nível/aura, responder e apagar mensagem)
// ============================================================
function setupChat(db, uid) {
  const messagesEl = document.getElementById("chat-messages");
  const form = document.getElementById("form-chat");
  const input = document.getElementById("chat-input");
  const feedback = document.getElementById("chat-feedback");
  const userRef = doc(db, "users", uid);

  const replyPreview = document.getElementById("chat-reply-preview");
  const replyPreviewName = document.getElementById("reply-preview-name");
  const replyPreviewSnippet = document.getElementById("reply-preview-snippet");
  const replyPreviewCancel = document.getElementById("reply-preview-cancel");

  let replyingTo = null; // { id, nome, text }

  function setReplyingTo(data) {
    replyingTo = data;
    if (data) {
      replyPreviewName.textContent = data.nome;
      replyPreviewSnippet.textContent = data.text;
      replyPreview.classList.remove("hidden");
      input.focus();
    } else {
      replyPreview.classList.add("hidden");
    }
  }

  replyPreviewCancel.addEventListener("click", () => setReplyingTo(null));

  // Delegação de eventos: funciona mesmo depois que a lista é
  // redesenhada a cada snapshot.
  messagesEl.addEventListener("click", async (e) => {
    const replyBtn = e.target.closest(".msg-reply-btn");
    if (replyBtn) {
      setReplyingTo({
        id: replyBtn.dataset.id,
        nome: replyBtn.dataset.name,
        text: replyBtn.dataset.text
      });
      return;
    }

    const delBtn = e.target.closest(".msg-delete-btn");
    if (delBtn) {
      const ok = window.confirm("Apagar esta mensagem?");
      if (!ok) return;
      try {
        await deleteDoc(doc(db, "messages", delBtn.dataset.id));
      } catch (err) {
        console.error("Erro ao apagar mensagem:", err);
        feedback.textContent = "❌ Erro ao apagar: " + err.message;
        feedback.classList.add("err");
      }
    }
  });

  const q = query(collection(db, "messages"), orderBy("timestamp", "asc"), limit(150));

  onSnapshot(q, (snap) => {
    messagesEl.innerHTML = "";
    snap.forEach((docSnap) => {
      const m = docSnap.data();
      const msgXp = m.xp || 0;
      const isOwn = m.userId === uid;

      const replyHTML = m.replyTo
        ? `<div class="msg-reply-quote">↪ <strong>${escapeHTML(m.replyTo.nome || "Anônimo")}</strong>: ${escapeHTML(m.replyTo.text || "")}</div>`
        : "";

      const item = document.createElement("div");
      item.className = "chat-msg";
      item.innerHTML = `
        <img class="avatar ${auraClass(msgXp)}" src="${avatarUrlFromId(m.avatar)}" alt="avatar" />
        <div class="msg-body">
          <div class="msg-header">
            <span class="msg-name">${escapeHTML(m.nome || "Anônimo")}</span>
            <span class="msg-level">Nível ${levelFromXp(msgXp)}</span>
          </div>
          ${replyHTML}
          <span class="msg-text">${escapeHTML(m.text || "")}</span>
          <div class="msg-actions">
            <button type="button" class="msg-action-btn msg-reply-btn"
              data-id="${docSnap.id}"
              data-name="${escapeAttr(m.nome || "Anônimo")}"
              data-text="${escapeAttr((m.text || "").slice(0, 80))}">↩ Responder</button>
            ${isOwn ? `<button type="button" class="msg-action-btn msg-delete-btn" data-id="${docSnap.id}">🗑 Apagar</button>` : ""}
          </div>
        </div>
      `;
      messagesEl.appendChild(item);
    });
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }, (err) => {
    console.error("Erro ao ouvir chat:", err);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;

    const submitBtn = form.querySelector("button[type=submit]");
    input.disabled = true;
    submitBtn.disabled = true;
    feedback.textContent = "Enviando...";
    feedback.className = "feedback info";

    try {
      const userSnap = await getDoc(userRef);
      const userData = userSnap.exists() ? userSnap.data() : {};

      await addDoc(collection(db, "messages"), {
        userId: uid,
        nome: userData.apelido || "Anônimo",
        avatar: userData.avatar || DEFAULT_AVATAR_ID,
        xp: userData.xp || 0,
        text,
        replyTo: replyingTo ? { id: replyingTo.id, nome: replyingTo.nome, text: replyingTo.text } : null,
        timestamp: serverTimestamp()
      });

      await updateDoc(userRef, { xp: increment(XP_MESSAGE) });

      input.value = "";
      setReplyingTo(null);
      feedback.textContent = `✅ Enviado! +${XP_MESSAGE} XP`;
      feedback.classList.remove("err");
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao enviar mensagem:", err);
      feedback.textContent = "❌ Erro ao enviar: " + err.message;
      feedback.classList.remove("ok");
      feedback.classList.add("err");
    } finally {
      input.disabled = false;
      submitBtn.disabled = false;
      input.focus();
    }
  });
}

// ============================================================
// RANKING (leaderboard global por XP, com nível e aura)
// ============================================================
function setupRanking(db) {
  const listEl = document.getElementById("ranking-list");
  const feedback = document.getElementById("ranking-feedback");

  const q = query(collection(db, "users"), orderBy("xp", "desc"), limit(50));

  onSnapshot(q, (snap) => {
    listEl.innerHTML = "";

    if (snap.empty) {
      listEl.innerHTML = `<p class="ranking-empty">Ninguém na House ainda. Seja o primeiro a ganhar XP!</p>`;
      return;
    }

    let position = 0;
    snap.forEach((docSnap) => {
      position += 1;
      const d = docSnap.data();
      const xp = d.xp || 0;
      const row = document.createElement("div");
      row.className = "rank-row" + (position <= 3 ? ` top-${position}` : "");

      const { rank } = getRankInfo(xp);

      row.innerHTML = `
        <span class="rank-pos">#${position}</span>
        <img class="avatar ${auraClass(xp)}" src="${avatarUrlFromId(d.avatar)}" alt="avatar" />
        <div class="rank-info">
          <div class="rank-name">${escapeHTML(d.apelido || "Anônimo")}</div>
          <div class="rank-xp">${xp} XP · Nível ${levelFromXp(xp)}</div>
        </div>
        <span class="rank-badge rank-${rank}">${rank}</span>
      `;
      listEl.appendChild(row);
    });
  }, (err) => {
    console.error("Erro ao ouvir ranking:", err);
    feedback.textContent = "❌ Erro ao carregar ranking: " + err.message;
    feedback.classList.add("err");
  });
}

// ============================================================
// RANK / XP / NÍVEL / AURA HELPERS
// ============================================================
function getRankInfo(xp) {
  let current = RANKS[0];
  let next = RANKS[1] || null;

  for (let i = 0; i < RANKS.length; i++) {
    if (xp >= RANKS[i].min) {
      current = RANKS[i];
      next = RANKS[i + 1] || null;
    }
  }

  return { rank: current.rank, currentMin: current.min, nextMin: next ? next.min : null };
}

function levelFromXp(xp) {
  return Math.floor((xp || 0) / XP_PER_LEVEL) + 1;
}

function auraClass(xp) {
  return "aura-" + getRankInfo(xp || 0).rank;
}

function updateRankUI(xp) {
  const { rank, currentMin, nextMin } = getRankInfo(xp);
  const badge = document.getElementById("p-rank-badge");
  badge.textContent = rank;
  badge.className = "rank-badge rank-" + rank;

  const bar = document.getElementById("p-xp-bar");
  const nextLabel = document.getElementById("p-xp-next");

  if (nextMin === null) {
    bar.style.width = "100%";
    nextLabel.textContent = "rank máximo atingido!";
  } else {
    const progress = ((xp - currentMin) / (nextMin - currentMin)) * 100;
    bar.style.width = Math.max(4, Math.min(100, progress)) + "%";
    nextLabel.textContent = `faltam ${nextMin - xp} XP para o próximo rank`;
  }
}

// ============================================================
// HELPERS GERAIS
// ============================================================
function val(id) {
  return document.getElementById(id).value.trim();
}
function setText(id, text) {
  document.getElementById(id).textContent = text;
}
function setBtnLoading(btn, loading) {
  const label = btn.querySelector(".btn-label");
  const spinner = btn.querySelector(".btn-spinner");
  btn.disabled = loading;
  if (spinner) spinner.classList.toggle("hidden", !loading);
  if (label) label.style.opacity = loading ? "0.6" : "1";
}
function escapeHTML(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
function escapeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
function todayString() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}
