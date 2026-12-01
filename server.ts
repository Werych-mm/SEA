import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import nodemailer from 'nodemailer';
import { createServer as createViteServer } from 'vite';
import {
  EventItem,
  EventStatus,
  EventType,
  NotificationItem,
  Registration,
  UserAccount,
  UserRole,
} from './src/types';

interface StoredUser extends UserAccount {
  password: string;
}

interface PendingEmailChange {
  code: string;
  newEmail: string;
  expiresAt: number;
  attempts: number;
}

interface DatabaseSchema {
  users: StoredUser[];
  events: EventItem[];
  registrations: Registration[];
  notifications: NotificationItem[];
  pendingVerifications: Record<
    string,
    { code: string; user: StoredUser; expiresAt?: number; attempts?: number }
  >;
  pendingEmailChanges?: Record<string, PendingEmailChange>;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'sea-ifce-db.json');

const POSTER_TECH = '/src/assets/images/poster_tecnologia_ifce_1794858693692.jpg';
const POSTER_HEALTH = '/src/assets/images/poster_saude_bemestar_1794858693824.jpg';
const POSTER_VOZES = '/src/assets/images/poster_vozes_cultura_1794858693933.jpg';
const POSTER_ROBOTICA = '/src/assets/images/poster_oficina_robotica_1794858694324.jpg';
const POSTER_EXTENSAO = '/src/assets/images/poster_extensao_pesquisa_1794858694286.jpg';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(plain: string, stored: string): boolean {
  if (!stored) return false;
  if (stored.startsWith('scrypt:')) {
    const [, salt, hashHex] = stored.split(':');
    if (!salt || !hashHex) return false;
    const derived = crypto.scryptSync(plain, salt, 64);
    const expected = Buffer.from(hashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return plain === stored;
}

function signSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, iat: Date.now() }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      uid?: string;
    };
    return parsed.uid || null;
  } catch {
    return null;
  }
}

function createInitialDb(): DatabaseSchema {
  const users: StoredUser[] = [
    {
      id: 'usr-admin-1',
      name: 'Admin',
      email: 'admin@gmail.com',
      password: hashPassword('1989'),
      matriculaOrCpf: 'ADMIN-IFCE-01',
      birthDate: '1989-01-01',
      role: UserRole.Admin,
      roleTitle: 'Admin',
      bio: 'Administrador geral do Sistema de Eventos Acadêmicos (SEA) do IFCE Campus Cedro. Responsável pela moderação de usuários, eventos e avisos oficiais.',
      blocked: false,
      followers: ['usr-docente-1', 'usr-estudante-1'],
      following: ['usr-docente-1', 'usr-docente-2'],
      showCreatedEventsOnProfile: true,
      notificationPrefs: {
        receiveNotifications: true,
        eventCreated: true,
        eventReminder: true,
      },
    },
    {
      id: 'usr-docente-1',
      name: 'Prof. Dr. Carlos Eduardo Lima',
      email: 'carlos.lima@gmail.com',
      password: hashPassword('123'),
      matriculaOrCpf: '1849201',
      birthDate: '1984-05-14',
      role: UserRole.Docente,
      roleTitle: 'Docente — Sistemas de Informação',
      bio: 'Coordenador de projetos de pesquisa e extensão no IFCE Campus Cedro. Foco em Engenharia de Software, Computação Aplicada e Inclusão Digital no Centro-Sul Cearense.',
      blocked: false,
      followers: ['usr-estudante-1', 'usr-externo-1'],
      following: ['usr-docente-2'],
      showCreatedEventsOnProfile: true,
      notificationPrefs: {
        receiveNotifications: true,
        eventCreated: true,
        eventReminder: true,
      },
    },
    {
      id: 'usr-docente-2',
      name: 'Profa. Ma. Mariana Albuquerque',
      email: 'mariana.albuquerque@gmail.com',
      password: hashPassword('123'),
      matriculaOrCpf: '2190443',
      birthDate: '1989-11-02',
      role: UserRole.Docente,
      roleTitle: 'Docente — Núcleo de Saúde e Humanidades',
      bio: 'Pesquisadora em Saúde Coletiva, Bem-Estar Estudantil e Ações Afirmativas no IFCE Campus Cedro.',
      blocked: false,
      followers: ['usr-docente-1', 'usr-estudante-1'],
      following: ['usr-docente-1'],
      showCreatedEventsOnProfile: true,
      notificationPrefs: {
        receiveNotifications: true,
        eventCreated: true,
        eventReminder: true,
      },
    },
    {
      id: 'usr-estudante-1',
      name: 'Ana Beatriz Ferreira',
      email: 'ana.ferreira@gmail.com',
      password: hashPassword('123'),
      matriculaOrCpf: '20241030400125',
      birthDate: '2004-03-22',
      role: UserRole.Estudante,
      roleTitle: 'Estudante — Bacharelado em Sistemas de Informação',
      bio: 'Graduanda em Sistemas de Informação e bolsista de Iniciação Científica (PIBIC/IFCE). Entusiasta de IA aplicada à educação.',
      blocked: false,
      followers: [],
      following: ['usr-docente-1', 'usr-docente-2'],
      showCreatedEventsOnProfile: true,
      notificationPrefs: {
        receiveNotifications: true,
        eventCreated: true,
        eventReminder: true,
      },
    },
    {
      id: 'usr-externo-1',
      name: 'João Pedro Vasconcelos',
      email: 'joao.vasconcelos@gmail.com',
      password: hashPassword('123'),
      matriculaOrCpf: '',
      role: UserRole.Externo,
      roleTitle: 'Participante — Não sou do campus',
      bio: 'Desenvolvedor full-stack egresso e participante ativo dos minicursos e eventos abertos à comunidade no Campus Cedro.',
      blocked: false,
      followers: [],
      following: ['usr-docente-1'],
      showCreatedEventsOnProfile: false,
      notificationPrefs: {
        receiveNotifications: true,
        eventCreated: false,
        eventReminder: true,
      },
    },
  ];

  const events: EventItem[] = [
    {
      id: 'evt-1',
      organizerId: 'usr-docente-1',
      organizerName: 'Prof. Dr. Carlos Eduardo Lima',
      organizerRoleTitle: 'Docente — Sistemas de Informação',
      title: 'XI Semana de Tecnologia e Inovação do IFCE Cedro',
      description:
        'Encontro acadêmico anual reunindo palestras, sessões técnicas de artigos científicos e oficinas práticas de prototipagem eletrônica, inteligência artificial e desenvolvimento web sustentável.',
      bannerUrl: POSTER_TECH,
      location: 'Auditório Principal — Bloco A',
      startDate: '2026-11-24',
      endDate: '2026-11-26',
      startTime: '08:30',
      endTime: '17:30',
      maxSlots: 120,
      registeredCount: 84,
      eventType: EventType.Palestra,
      status: EventStatus.EmAndamento,
      institutionalOnly: false,
      generateCertificate: true,
      workloadHours: 20,
      eventCode: 'Q87OP',
      createdAt: '2026-10-15T10:00:00.000Z',
      subevents: [
        {
          id: 'sub-101',
          title: 'Oficina de Prototipagem com Arduino e IoT',
          description: 'Sessão prática de sensores ambientais conectados à nuvem.',
          bannerUrl: POSTER_ROBOTICA,
          location: 'Laboratório de Hardware 02',
          startDate: '2026-11-25',
          endDate: '2026-11-25',
          startTime: '14:00',
          endTime: '17:00',
          maxSlots: 30,
          registeredCount: 24,
          eventType: EventType.Oficina,
          institutionalOnly: true,
          generateCertificate: true,
          workloadHours: 4,
        },
      ],
    },
    {
      id: 'evt-2',
      organizerId: 'usr-docente-2',
      organizerName: 'Profa. Ma. Mariana Albuquerque',
      organizerRoleTitle: 'Docente — Núcleo de Saúde e Humanidades',
      title: 'Palestra de Higiene, Saúde Mental e Autocuidado Acadêmico',
      description:
        'Roda orientativa sobre prevenção à saúde no ambiente escolar, ergonomia nos estudos e estratégias práticas de equilíbrio emocional durante o semestre letivo.',
      bannerUrl: POSTER_HEALTH,
      location: 'Auditório Principal',
      startDate: '2026-11-18',
      endDate: '2026-11-18',
      startTime: '14:00',
      endTime: '16:00',
      maxSlots: 60,
      registeredCount: 48,
      eventType: EventType.Palestra,
      status: EventStatus.EmBreve,
      institutionalOnly: false,
      generateCertificate: true,
      workloadHours: 2,
      eventCode: null,
      createdAt: '2026-11-01T09:00:00.000Z',
      subevents: [],
    },
    {
      id: 'evt-3',
      organizerId: 'usr-docente-2',
      organizerName: 'Profa. Ma. Mariana Albuquerque',
      organizerRoleTitle: 'Docente — Núcleo de Saúde e Humanidades',
      title: 'Vozes do Campus: Literatura, Diversidade e Cultura Regional',
      description:
        'Roda de conversa interdisciplinar com estudantes, docentes e escritores do Cariri e Centro-Sul sobre memória cultural, inclusão e produção literária contemporânea.',
      bannerUrl: POSTER_VOZES,
      location: 'Biblioteca Central — Sala Multimeios',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      startTime: '15:30',
      endTime: '17:30',
      maxSlots: 45,
      registeredCount: 31,
      eventType: EventType.RodaConversa,
      status: EventStatus.EmBreve,
      institutionalOnly: false,
      generateCertificate: true,
      workloadHours: 3,
      eventCode: null,
      createdAt: '2026-11-02T14:20:00.000Z',
      subevents: [],
    },
    {
      id: 'evt-4',
      organizerId: 'usr-docente-1',
      organizerName: 'Prof. Dr. Carlos Eduardo Lima',
      organizerRoleTitle: 'Docente — Sistemas de Informação',
      title: 'Minicurso de Robótica Educacional e Automação Industrial',
      description:
        'Introdução à cinemática de manipuladores robóticos, controle PID embarcado e programação em C++ para sistemas mecatrônicos.',
      bannerUrl: POSTER_ROBOTICA,
      location: 'Laboratório de Automação — Bloco C',
      startDate: '2026-11-28',
      endDate: '2026-11-29',
      startTime: '08:00',
      endTime: '12:00',
      maxSlots: 25,
      registeredCount: 19,
      eventType: EventType.MiniCurso,
      status: EventStatus.EmBreve,
      institutionalOnly: true,
      generateCertificate: true,
      workloadHours: 8,
      eventCode: null,
      createdAt: '2026-11-04T11:10:00.000Z',
      subevents: [],
    },
    {
      id: 'evt-5',
      organizerId: 'usr-docente-1',
      organizerName: 'Prof. Dr. Carlos Eduardo Lima',
      organizerRoleTitle: 'Docente — Sistemas de Informação',
      title: 'Seminário de Pesquisa, Extensão e Energias Renováveis',
      description:
        'Apresentação de artigos e relatórios de iniciação científica sobre sistemas fotovoltaicos, eficiência energética no semiárido e tecnologias sociais.',
      bannerUrl: POSTER_EXTENSAO,
      location: 'Auditório de Engenharia — Bloco B',
      startDate: '2026-10-12',
      endDate: '2026-10-13',
      startTime: '09:00',
      endTime: '18:00',
      maxSlots: 90,
      registeredCount: 88,
      eventType: EventType.Palestra,
      status: EventStatus.Finalizado,
      institutionalOnly: false,
      generateCertificate: true,
      workloadHours: 12,
      eventCode: 'CED26',
      createdAt: '2026-09-20T08:00:00.000Z',
      subevents: [],
    },
    {
      id: 'evt-6',
      organizerId: 'usr-docente-2',
      organizerName: 'Profa. Ma. Mariana Albuquerque',
      organizerRoleTitle: 'Docente — Núcleo de Saúde e Humanidades',
      title: 'Oficina de Escrita Científica e Normas ABNT para Artigos',
      description:
        'Workshop prático para estruturar resumos expandidos, artigos completos e citações científicas para periódicos e anais de congressos.',
      bannerUrl: POSTER_EXTENSAO,
      location: 'Sala 04 — Pós-Graduação',
      startDate: '2026-11-22',
      endDate: '2026-11-22',
      startTime: '09:00',
      endTime: '12:00',
      maxSlots: 40,
      registeredCount: 27,
      eventType: EventType.Oficina,
      status: EventStatus.EmBreve,
      institutionalOnly: true,
      generateCertificate: true,
      workloadHours: 4,
      eventCode: null,
      createdAt: '2026-11-05T15:00:00.000Z',
      subevents: [],
    },
    {
      id: 'evt-7',
      organizerId: 'usr-docente-2',
      organizerName: 'Profa. Ma. Mariana Albuquerque',
      organizerRoleTitle: 'Docente — Núcleo de Saúde e Humanidades',
      title: 'Mostra Integrada de Projetos Culturais e Esportivos',
      description:
        'Exposição aberta de grupos artísticos, projetos de extensão comunitária e torneios estudantis integrados ao calendário acadêmico.',
      bannerUrl: POSTER_VOZES,
      location: 'Ginásio Poliesportivo — IFCE Cedro',
      startDate: '2026-12-03',
      endDate: '2026-12-03',
      startTime: '13:30',
      endTime: '17:30',
      maxSlots: 150,
      registeredCount: 64,
      eventType: EventType.Outros,
      status: EventStatus.EmBreve,
      institutionalOnly: false,
      generateCertificate: true,
      workloadHours: 4,
      eventCode: null,
      createdAt: '2026-11-08T12:00:00.000Z',
      subevents: [],
    },
  ];

  const registrations: Registration[] = [
    {
      id: 'reg-1',
      eventId: 'evt-1',
      userId: 'usr-estudante-1',
      status: 'cadastrado',
      registeredAt: '2026-11-10T10:00:00.000Z',
    },
    {
      id: 'reg-2',
      eventId: 'evt-5',
      userId: 'usr-estudante-1',
      status: 'presente',
      checkedInCode: 'CED26',
      certificateCode: 'SEA-IFCE-2026-CED26-8410',
      registeredAt: '2026-10-01T08:30:00.000Z',
      checkedInAt: '2026-10-12T09:15:00.000Z',
    },
    {
      id: 'reg-3',
      eventId: 'evt-2',
      userId: 'usr-docente-1',
      status: 'cadastrado',
      registeredAt: '2026-11-11T14:00:00.000Z',
    },
    {
      id: 'reg-4',
      eventId: 'evt-5',
      userId: 'usr-docente-1',
      status: 'presente',
      checkedInCode: 'CED26',
      certificateCode: 'SEA-IFCE-2026-CED26-1102',
      registeredAt: '2026-10-01T11:00:00.000Z',
      checkedInAt: '2026-10-12T09:20:00.000Z',
    },
    {
      id: 'reg-5',
      eventId: 'evt-5',
      userId: 'usr-externo-1',
      status: 'presente',
      checkedInCode: 'CED26',
      certificateCode: 'SEA-IFCE-2026-CED26-5592',
      registeredAt: '2026-10-02T16:00:00.000Z',
      checkedInAt: '2026-10-12T09:25:00.000Z',
    },
  ];

  const notifications: NotificationItem[] = [
    {
      id: 'not-1',
      category: 'Docentes',
      senderName: 'Profa. Mariana Albuquerque',
      senderRole: 'Docente',
      title: 'Palestra de Higiene e Autocuidado',
      message: 'haverá um atraso de 10 minutos na abertura do auditório, aguardem.',
      timestamp: '16 de Nov às 13:40',
      read: false,
      type: 'info',
    },
    {
      id: 'not-2',
      category: 'Eventos',
      senderName: 'Sistema SEA',
      title: 'Lembrete de início',
      message: 'O evento "XI Semana de Tecnologia e Inovação" está com credenciamento aberto (código Q87OP).',
      timestamp: '16 de Nov às 13:10',
      read: false,
      type: 'reminder',
    },
  ];

  return {
    users,
    events,
    registrations,
    notifications,
    pendingVerifications: {},
    pendingEmailChanges: {},
  };
}

function loadDb(): DatabaseSchema {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const initial = createInitialDb();
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as DatabaseSchema;
    let changed = false;

    parsed.events = (parsed.events || []).map((e) => {
      if ((e.eventType as string) === 'Simpósio') {
        changed = true;
        return { ...e, eventType: EventType.Palestra };
      }
      return e;
    });

    parsed.users = (parsed.users || []).map((u) => {
      const next = { ...u };
      if (next.email.endsWith('@ifce.edu.br')) {
        next.email = next.email.replace(/@ifce\.edu\.br$/i, '@gmail.com');
        changed = true;
      } else if (next.email.endsWith('@aluno.ifce.edu.br')) {
        next.email = next.email.replace(/@aluno\.ifce\.edu\.br$/i, '@gmail.com');
        changed = true;
      }
      if (next.password && !next.password.startsWith('scrypt:')) {
        next.password = hashPassword(next.password);
        changed = true;
      }
      if (next.blocked === undefined) {
        next.blocked = false;
        changed = true;
      }
      if (next.matriculaOrCpf === '048.392.113-90' || next.matriculaOrCpf === 'Não informado') {
        next.matriculaOrCpf = '';
        changed = true;
      }
      if (next.matriculaOrCpf && /^SIAPE\s+\d+$/i.test(next.matriculaOrCpf)) {
        next.matriculaOrCpf = next.matriculaOrCpf.replace(/^SIAPE\s+/i, '');
        changed = true;
      }
      return next;
    });

    if (!parsed.users.some((u) => u.email.toLowerCase() === 'admin@gmail.com')) {
      const initialAdmin = createInitialDb().users.find((u) => u.id === 'usr-admin-1');
      if (initialAdmin) {
        parsed.users.unshift(initialAdmin);
        changed = true;
      }
    }

    if (!parsed.pendingEmailChanges) {
      parsed.pendingEmailChanges = {};
      changed = true;
    }

    if (changed) {
      fs.writeFileSync(DB_FILE, JSON.stringify(parsed, null, 2), 'utf-8');
    }
    return parsed;
  } catch {
    const initial = createInitialDb();
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
}

function saveDb(db: DatabaseSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf-8');
}

function sanitizeUser(u: StoredUser): UserAccount {
  const { password: _pwd, ...rest } = u;
  return rest;
}

function randomCode(len = 5): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function isSafeMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/')) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function validatePasswordPolicy(pwd: string): string | null {
  if (!pwd || pwd.length < 6) {
    return 'A nova senha deve ter pelo menos 6 caracteres.';
  }
  if (!/[a-zA-Z]/.test(pwd) || !/\d/.test(pwd)) {
    return 'A nova senha deve conter pelo menos uma letra e um número.';
  }
  return null;
}

function parseMinutes(timeStr: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec((timeStr || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function validateAndComputeEventWorkload(params: {
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
}): { error?: string; computedHours: number } {
  const sDate = (params.startDate || '').trim();
  const eDate = (params.endDate || params.startDate || '').trim();
  if (sDate && eDate && eDate < sDate) {
    return { error: 'A data final não pode ser anterior à data inicial.', computedHours: 0 };
  }

  const startMins = parseMinutes(params.startTime);
  const endMins = parseMinutes(params.endTime);
  if (startMins === null || endMins === null) {
    return { error: 'Informe horários válidos de início e término.', computedHours: 0 };
  }
  if (endMins <= startMins) {
    return {
      error: 'A hora final deve ser posterior à hora inicial.',
      computedHours: 0,
    };
  }

  let days = 1;
  if (sDate && eDate) {
    const d1 = new Date(`${sDate}T00:00:00Z`).getTime();
    const d2 = new Date(`${eDate}T00:00:00Z`).getTime();
    if (!Number.isNaN(d1) && !Number.isNaN(d2) && d2 >= d1) {
      days = Math.max(1, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)) + 1);
    }
  }
  const totalHours = Math.max(1, Math.round(((endMins - startMins) * days / 60) * 10) / 10);
  return { computedHours: totalHours };
}

async function sendVerificationEmail(params: {
  to: string;
  userName: string;
  code: string;
  purpose: 'register' | 'email-change';
}): Promise<{ emailSent: boolean; reason?: string }> {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const from = process.env.SMTP_FROM?.trim() || user || 'no-reply@sea-ifce.local';

  if (!host || !user || !pass) {
    return { emailSent: false, reason: 'SMTP_NOT_CONFIGURED' };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });

    const isEmailChange = params.purpose === 'email-change';
    const subject = isEmailChange
      ? 'SEA IFCE — Código de confirmação de alteração de e-mail'
      : 'SEA IFCE — Código de verificação de cadastro';
    const intro = isEmailChange
      ? 'Recebemos uma solicitação para atualizar o endereço de e-mail da sua conta no SEA IFCE Campus Cedro.'
      : 'Use o código de 5 dígitos abaixo para confirmar seu cadastro no SEA IFCE Campus Cedro:';

    await transporter.sendMail({
      from: `"SEA IFCE Campus Cedro" <${from}>`,
      to: params.to,
      subject,
      text: `Olá, ${params.userName}!\n\n${intro}\n\nCódigo de verificação: ${params.code}\n\nEste código expira em 15 minutos.`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #d1fae5; border-radius: 16px; padding: 24px; background: #ffffff;">
          <h2 style="color: #065f46; margin: 0 0 12px;">SEA • IFCE Campus Cedro</h2>
          <p style="color: #334155; font-size: 14px; line-height: 1.5;">Olá, <strong>${params.userName.replace(/[<>&"]/g, '')}</strong>!</p>
          <p style="color: #475569; font-size: 14px; line-height: 1.5;">${intro}</p>
          <div style="margin: 24px 0; padding: 16px; border-radius: 12px; background: #ecfdf5; border: 1px solid #86efac; text-align: center;">
            <span style="font-family: monospace; font-size: 28px; font-weight: bold; letter-spacing: 8px; color: #064e3b;">${params.code}</span>
          </div>
          <p style="color: #64748b; font-size: 12px;">Este código é válido por 15 minutos. Caso não tenha solicitado, ignore esta mensagem.</p>
        </div>
      `,
    });

    return { emailSent: true };
  } catch (err) {
    console.error('Erro ao enviar e-mail SMTP:', err);
    return { emailSent: false, reason: 'SMTP_SEND_ERROR' };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  let db = loadDb();

  function getAuthUser(req: express.Request): StoredUser | undefined {
    const authHeader = req.header('authorization') || '';
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const uid = verifySessionToken(token);
      if (uid) {
        const found = db.users.find((u) => u.id === uid && !u.blocked);
        if (found) return found;
      }
    }
    return undefined;
  }

  // Bootstrap application data
  app.get('/api/bootstrap', (req, res) => {
    const currentUser = getAuthUser(req);
    if (!currentUser) {
      res.json({
        user: null,
        users: [],
        events: [],
        registrations: [],
        notifications: [],
      });
      return;
    }

    const canSeeAllUsers =
      currentUser.role === UserRole.Admin || currentUser.role === UserRole.Docente;
    const visibleUsers = canSeeAllUsers
      ? db.users.map(sanitizeUser)
      : db.users
          .filter(
            (u) =>
              u.id === currentUser.id ||
              u.role === UserRole.Docente ||
              u.role === UserRole.Admin
          )
          .map(sanitizeUser);

    res.json({
      user: sanitizeUser(currentUser),
      users: visibleUsers,
      events: db.events,
      registrations: db.registrations,
      notifications: db.notifications,
    });
  });

  // Login (Admin enters via Docente selector with admin@gmail.com / 1989)
  app.post('/api/auth/login', (req, res) => {
    const { identifier, password, expectedRole } = req.body as {
      identifier: string;
      password: string;
      expectedRole?: UserRole;
    };
    const normalized = (identifier || '').trim().toLowerCase();
    const user = normalized
      ? db.users.find(
          (u) =>
            u.email.toLowerCase() === normalized ||
            (Boolean(u.matriculaOrCpf) && u.matriculaOrCpf!.toLowerCase() === normalized)
        )
      : undefined;

    if (!user || !verifyPassword(password || '', user.password)) {
      res.status(401).json({
        error: 'Credenciais inválidas. Verifique seus dados de acesso e senha.',
      });
      return;
    }

    if (user.blocked) {
      res.status(403).json({
        error: 'Esta conta está suspensa pela administração do SEA.',
      });
      return;
    }

    const roleMatches =
      !expectedRole ||
      user.role === expectedRole ||
      (user.role === UserRole.Admin && expectedRole === UserRole.Docente);

    if (!roleMatches) {
      res.status(403).json({
        error: `Esta conta pertence ao perfil "${user.role}". Selecione o perfil correspondente ou entre com outro e-mail.`,
      });
      return;
    }

    const token = signSessionToken(user.id);
    res.json({ user: sanitizeUser(user), token });
  });

  // Multi-step registration: sends verification code to user's email
  app.post('/api/auth/register', async (req, res) => {
    const {
      name,
      email,
      password,
      matriculaOrCpf,
      role,
      roleTitle,
      bio,
      avatarUrl,
    } = req.body as Partial<StoredUser>;

    if (!name || !email || !password || !role) {
      res.status(400).json({ error: 'Preencha todos os campos obrigatórios.' });
      return;
    }

    if (role === UserRole.Admin) {
      res.status(403).json({ error: 'Não é permitido cadastrar conta administrativa por esta rota.' });
      return;
    }

    if (/\d/.test(name)) {
      res.status(400).json({ error: 'O nome de usuário não pode conter números.' });
      return;
    }

    const cleanDoc = (matriculaOrCpf || '').trim();
    if (role === UserRole.Docente || role === UserRole.Estudante) {
      if (!cleanDoc || !/^\d+$/.test(cleanDoc)) {
        res.status(400).json({
          error:
            role === UserRole.Docente
              ? 'O SIAPE deve conter apenas números.'
              : 'A matrícula deve conter apenas números.',
        });
        return;
      }
    }

    const emailLower = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower)) {
      res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
      return;
    }

    if (db.users.some((u) => u.email.toLowerCase() === emailLower)) {
      res.status(409).json({ error: 'Já existe uma conta cadastrada com este e-mail.' });
      return;
    }

    if (avatarUrl && !isSafeMediaUrl(avatarUrl)) {
      res.status(400).json({ error: 'Formato de imagem inválido.' });
      return;
    }

    const code = String(crypto.randomInt(10000, 100000));
    const newUser: StoredUser = {
      id: `usr-${Date.now()}`,
      name: name.trim(),
      email: email.trim(),
      password: hashPassword(password),
      matriculaOrCpf: cleanDoc,
      role,
      roleTitle:
        (roleTitle || '').trim() ||
        (role === UserRole.Docente
          ? 'Docente — IFCE Campus Cedro'
          : role === UserRole.Estudante
            ? 'Estudante — IFCE Campus Cedro'
            : 'Participante externo'),
      bio: (bio || '').trim() || 'Membro da comunidade acadêmica do SEA IFCE.',
      avatarUrl,
      blocked: false,
      followers: [],
      following: [],
      showCreatedEventsOnProfile: true,
      notificationPrefs: {
        receiveNotifications: true,
        eventCreated: true,
        eventReminder: true,
      },
    };

    db.pendingVerifications[emailLower] = {
      code,
      user: newUser,
      expiresAt: Date.now() + 15 * 60 * 1000,
      attempts: 0,
    };
    saveDb(db);

    const delivery = await sendVerificationEmail({
      to: newUser.email,
      userName: newUser.name,
      code,
      purpose: 'register',
    });

    res.json({
      verificationRequired: true,
      email: newUser.email,
      emailSent: delivery.emailSent,
      ...(delivery.emailSent ? {} : { demoCode: code }),
    });
  });

  // Resend registration verification code
  app.post('/api/auth/resend-verification', async (req, res) => {
    const { email } = req.body as { email?: string };
    const emailLower = (email || '').trim().toLowerCase();
    const pending = db.pendingVerifications[emailLower];
    if (!pending) {
      res.status(404).json({ error: 'Solicitação de verificação não encontrada.' });
      return;
    }

    const code = String(crypto.randomInt(10000, 100000));
    pending.code = code;
    pending.expiresAt = Date.now() + 15 * 60 * 1000;
    pending.attempts = 0;
    saveDb(db);

    const delivery = await sendVerificationEmail({
      to: pending.user.email,
      userName: pending.user.name,
      code,
      purpose: 'register',
    });

    res.json({
      email: pending.user.email,
      emailSent: delivery.emailSent,
      ...(delivery.emailSent ? {} : { demoCode: code }),
    });
  });

  // Verify 5-digit code and finalize registration
  app.post('/api/auth/verify', (req, res) => {
    const { email, code } = req.body as { email: string; code: string };
    const emailLower = (email || '').trim().toLowerCase();
    const pending = db.pendingVerifications[emailLower];
    if (!pending) {
      res.status(404).json({ error: 'Solicitação de verificação não encontrada.' });
      return;
    }
    if (pending.expiresAt && Date.now() > pending.expiresAt) {
      res.status(400).json({ error: 'O código expirou. Clique em "Reenviar" para obter um novo.' });
      return;
    }
    if ((pending.attempts || 0) >= 5) {
      res.status(429).json({ error: 'Muitas tentativas inválidas. Solicite um novo código.' });
      return;
    }
    if (pending.code !== (code || '').trim()) {
      pending.attempts = (pending.attempts || 0) + 1;
      saveDb(db);
      res.status(400).json({ error: 'Código de verificação inválido. Tente novamente.' });
      return;
    }

    db.users.push(pending.user);
    delete db.pendingVerifications[emailLower];
    saveDb(db);
    const token = signSessionToken(pending.user.id);
    res.json({ user: sanitizeUser(pending.user), token });
  });

  // Step 1 of secure email change: verify current password and send 5-digit code to new email
  app.post('/api/auth/request-email-change', async (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }

    const { currentPassword, newEmail } = req.body as {
      currentPassword?: string;
      newEmail?: string;
    };

    if (!currentPassword || !verifyPassword(currentPassword, authUser.password)) {
      res.status(401).json({ error: 'Senha atual incorreta. Verifique para continuar.' });
      return;
    }

    const trimmedEmail = (newEmail || '').trim();
    const lowerNew = trimmedEmail.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lowerNew)) {
      res.status(400).json({ error: 'Informe um novo endereço de e-mail válido.' });
      return;
    }
    if (lowerNew === authUser.email.toLowerCase()) {
      res.status(400).json({ error: 'O novo e-mail deve ser diferente do e-mail atual.' });
      return;
    }
    if (db.users.some((u) => u.id !== authUser.id && u.email.toLowerCase() === lowerNew)) {
      res.status(409).json({ error: 'Este e-mail já está em uso por outra conta.' });
      return;
    }

    const code = String(crypto.randomInt(10000, 100000));
    db.pendingEmailChanges = db.pendingEmailChanges || {};
    db.pendingEmailChanges[authUser.id] = {
      code,
      newEmail: trimmedEmail,
      expiresAt: Date.now() + 15 * 60 * 1000,
      attempts: 0,
    };
    saveDb(db);

    const delivery = await sendVerificationEmail({
      to: trimmedEmail,
      userName: authUser.name,
      code,
      purpose: 'email-change',
    });

    res.json({
      verificationRequired: true,
      newEmail: trimmedEmail,
      emailSent: delivery.emailSent,
      ...(delivery.emailSent ? {} : { demoCode: code }),
    });
  });

  // Step 2 of secure email change: verify 5-digit code
  app.post('/api/auth/confirm-email-change', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }

    const { code } = req.body as { code?: string };
    const pending = db.pendingEmailChanges?.[authUser.id];
    if (!pending) {
      res.status(404).json({ error: 'Nenhuma solicitação de alteração de e-mail pendente.' });
      return;
    }
    if (Date.now() > pending.expiresAt) {
      delete db.pendingEmailChanges![authUser.id];
      saveDb(db);
      res.status(400).json({ error: 'Código expirado. Solicite uma nova alteração de e-mail.' });
      return;
    }
    if (pending.attempts >= 5) {
      delete db.pendingEmailChanges![authUser.id];
      saveDb(db);
      res.status(429).json({ error: 'Limite de tentativas excedido. Inicie a alteração novamente.' });
      return;
    }
    if (pending.code !== (code || '').trim()) {
      pending.attempts += 1;
      saveDb(db);
      res.status(400).json({ error: 'Código de confirmação inválido.' });
      return;
    }

    const lowerNew = pending.newEmail.toLowerCase();
    if (db.users.some((u) => u.id !== authUser.id && u.email.toLowerCase() === lowerNew)) {
      res.status(409).json({ error: 'Este e-mail já foi cadastrado em outra conta.' });
      return;
    }

    authUser.email = pending.newEmail;
    delete db.pendingEmailChanges![authUser.id];
    saveDb(db);
    res.json({ user: sanitizeUser(authUser) });
  });

  // Secure password change: verifies current password, confirmation match, and password strength
  app.post('/api/auth/change-password', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }

    const { currentPassword, newPassword, confirmPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    };

    if (!currentPassword || !verifyPassword(currentPassword, authUser.password)) {
      res.status(401).json({ error: 'A senha atual informada está incorreta.' });
      return;
    }
    if (!newPassword || newPassword !== confirmPassword) {
      res.status(400).json({ error: 'A nova senha e a confirmação não coincidem.' });
      return;
    }
    if (currentPassword === newPassword) {
      res.status(400).json({ error: 'A nova senha deve ser diferente da senha atual.' });
      return;
    }

    const policyErr = validatePasswordPolicy(newPassword);
    if (policyErr) {
      res.status(400).json({ error: policyErr });
      return;
    }

    authUser.password = hashPassword(newPassword);
    saveDb(db);
    const token = signSessionToken(authUser.id);
    res.json({ user: sanitizeUser(authUser), token });
  });

  // Update profile / account / notification settings / admin moderation
  app.put('/api/users/:id', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const isAdmin = authUser.role === UserRole.Admin;
    const isManagingOtherAsAdmin = isAdmin && authUser.id !== req.params.id;
    if (authUser.id !== req.params.id && !isAdmin) {
      res.status(403).json({ error: 'Sem permissão para editar este usuário.' });
      return;
    }

    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }

    const {
      name,
      roleTitle,
      bio,
      email,
      password,
      role,
      matriculaOrCpf,
      blocked,
      avatarUrl,
      showCreatedEventsOnProfile,
      notificationPrefs,
    } = req.body as Partial<StoredUser>;

    if (name !== undefined) {
      if (!name.trim() || /\d/.test(name)) {
        res.status(400).json({ error: 'O nome de usuário não pode conter números.' });
        return;
      }
      user.name = name.trim();
    }
    if (role !== undefined && role !== user.role) {
      if (!isAdmin) {
        res.status(403).json({
          error: 'Apenas administradores podem alterar o tipo de perfil de um usuário.',
        });
        return;
      }
      user.role = role;
    }
    if (email !== undefined && email.trim().toLowerCase() !== user.email.toLowerCase()) {
      if (!isManagingOtherAsAdmin) {
        res.status(400).json({
          error: 'Para alterar seu e-mail, utilize o fluxo com confirmação de senha e código.',
        });
        return;
      }
      const nextEmail = email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        res.status(400).json({ error: 'Informe um e-mail válido.' });
        return;
      }
      if (db.users.some((u) => u.id !== user.id && u.email.toLowerCase() === nextEmail.toLowerCase())) {
        res.status(409).json({ error: 'Já existe uma conta utilizando este e-mail.' });
        return;
      }
      user.email = nextEmail;
    }
    if (password && password.trim().length > 0) {
      if (!isManagingOtherAsAdmin) {
        res.status(400).json({
          error: 'Para alterar sua senha, confirme a senha atual no procedimento de segurança.',
        });
        return;
      }
      const policyErr = validatePasswordPolicy(password.trim());
      if (policyErr) {
        res.status(400).json({ error: policyErr });
        return;
      }
      user.password = hashPassword(password.trim());
    }
    if (roleTitle !== undefined) user.roleTitle = roleTitle.trim();
    if (bio !== undefined) user.bio = bio;
    if (matriculaOrCpf !== undefined) {
      const targetRole = user.role;
      const cleanDocUpdate = matriculaOrCpf.trim();
      if (
        (targetRole === UserRole.Docente || targetRole === UserRole.Estudante) &&
        cleanDocUpdate &&
        !/^\d+$/.test(cleanDocUpdate)
      ) {
        res.status(400).json({ error: 'SIAPE e Matrícula devem conter apenas números.' });
        return;
      }
      user.matriculaOrCpf = cleanDocUpdate;
    }
    if (blocked !== undefined && isAdmin) {
      if (user.id === authUser.id && blocked) {
        res.status(400).json({ error: 'Não é possível bloquear sua própria conta.' });
        return;
      }
      user.blocked = Boolean(blocked);
    }
    if (avatarUrl !== undefined) {
      if (avatarUrl && !isSafeMediaUrl(avatarUrl)) {
        res.status(400).json({ error: 'Formato de imagem inválido.' });
        return;
      }
      user.avatarUrl = avatarUrl;
    }
    if (showCreatedEventsOnProfile !== undefined) {
      user.showCreatedEventsOnProfile = showCreatedEventsOnProfile;
    }
    if (notificationPrefs !== undefined) {
      user.notificationPrefs = { ...user.notificationPrefs, ...notificationPrefs };
    }

    saveDb(db);
    res.json({ user: sanitizeUser(user) });
  });

  app.delete('/api/users/:id', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const isAdmin = authUser.role === UserRole.Admin;
    if (authUser.id !== req.params.id && !isAdmin) {
      res.status(403).json({ error: 'Sem permissão para excluir este usuário.' });
      return;
    }
    if (isAdmin && authUser.id === req.params.id && req.query.adminAction === 'true') {
      res.status(400).json({ error: 'Não é possível excluir a conta administrativa ativa por aqui.' });
      return;
    }

    const idx = db.users.findIndex((u) => u.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }
    db.users.splice(idx, 1);
    db.registrations = db.registrations.filter((r) => r.userId !== req.params.id);
    saveDb(db);
    res.json({ deleted: true });
  });

  // Follow / unfollow organizer (Estudante & Externo can only follow Docente or Admin)
  app.post('/api/users/:id/follow', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }
    if (target.id === authUser.id) {
      res.status(400).json({ error: 'Não é possível seguir o próprio perfil.' });
      return;
    }
    if (
      (authUser.role === UserRole.Estudante || authUser.role === UserRole.Externo) &&
      target.role !== UserRole.Docente &&
      target.role !== UserRole.Admin
    ) {
      res.status(403).json({
        error: 'Estudantes e participantes externos só podem seguir docentes e administradores.',
      });
      return;
    }

    const followerId = authUser.id;
    const isFollowing = target.followers.includes(followerId);
    if (isFollowing) {
      target.followers = target.followers.filter((id) => id !== followerId);
      authUser.following = authUser.following.filter((id) => id !== target.id);
    } else {
      target.followers.push(followerId);
      authUser.following.push(target.id);
    }
    saveDb(db);
    res.json({
      following: !isFollowing,
      target: sanitizeUser(target),
      follower: sanitizeUser(authUser),
    });
  });

  // Create event
  app.post('/api/events', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    if (authUser.role !== UserRole.Docente && authUser.role !== UserRole.Admin) {
      res.status(403).json({ error: 'Apenas docentes e administradores podem criar eventos.' });
      return;
    }

    const body = req.body as Partial<EventItem>;
    const startDate = body.startDate || '2026-12-01';
    const endDate = body.endDate || startDate;
    const startTime = body.startTime || '08:00';
    const endTime = body.endTime || '12:00';

    const mainValidation = validateAndComputeEventWorkload({
      startDate,
      endDate,
      startTime,
      endTime,
    });
    if (mainValidation.error) {
      res.status(400).json({ error: mainValidation.error });
      return;
    }

    const subeventsList = Array.isArray(body.subevents) ? body.subevents : [];
    const normalizedSubevents = [];
    for (const sub of subeventsList) {
      const subValidation = validateAndComputeEventWorkload({
        startDate: sub.startDate || startDate,
        endDate: sub.endDate || sub.startDate || endDate,
        startTime: sub.startTime || '14:00',
        endTime: sub.endTime || '17:00',
      });
      if (subValidation.error) {
        res.status(400).json({ error: `Subevento "${sub.title}": ${subValidation.error}` });
        return;
      }
      normalizedSubevents.push({
        ...sub,
        workloadHours: Number(sub.workloadHours) > 0 ? Number(sub.workloadHours) : subValidation.computedHours,
      });
    }

    const newEvent: EventItem = {
      id: `evt-${Date.now()}`,
      organizerId: authUser.id,
      organizerName: authUser.name,
      organizerRoleTitle: authUser.roleTitle,
      title: body.title?.trim() || 'Novo Evento Acadêmico',
      description: body.description?.trim() || 'Evento acadêmico do IFCE Campus Cedro.',
      bannerUrl: body.bannerUrl || POSTER_TECH,
      location: body.location?.trim() || 'Auditório Principal',
      startDate,
      endDate,
      startTime,
      endTime,
      maxSlots: Number(body.maxSlots) || 50,
      registeredCount: 0,
      eventType: body.eventType || EventType.Palestra,
      status: body.status || EventStatus.EmAndamento,
      institutionalOnly: Boolean(body.institutionalOnly),
      generateCertificate: body.generateCertificate !== false,
      workloadHours:
        Number(body.workloadHours) > 0
          ? Number(body.workloadHours)
          : mainValidation.computedHours,
      eventCode: null,
      subevents: normalizedSubevents,
      createdAt: new Date().toISOString(),
    };

    db.events.unshift(newEvent);
    db.notifications.unshift({
      id: `not-${Date.now()}`,
      category: 'Eventos',
      senderName: authUser.name,
      senderRole: authUser.roleTitle,
      title: 'Novo evento publicado',
      message: `O evento "${newEvent.title}" já está aberto para inscrições.`,
      timestamp: 'Agora mesmo',
      read: false,
      type: 'info',
    });
    saveDb(db);
    res.status(201).json({ event: newEvent });
  });

  // Update event
  app.put('/api/events/:id', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const evt = db.events.find((e) => e.id === req.params.id);
    if (!evt) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }
    if (authUser.role !== UserRole.Admin && evt.organizerId !== authUser.id) {
      res.status(403).json({ error: 'Sem permissão para editar este evento.' });
      return;
    }

    const { id: _ignoreId, organizerId: _ignoreOrg, ...allowedUpdates } =
      req.body as Partial<EventItem>;

    const nextStartDate = allowedUpdates.startDate ?? evt.startDate;
    const nextEndDate = allowedUpdates.endDate ?? evt.endDate;
    const nextStartTime = allowedUpdates.startTime ?? evt.startTime;
    const nextEndTime = allowedUpdates.endTime ?? evt.endTime;

    const validation = validateAndComputeEventWorkload({
      startDate: nextStartDate,
      endDate: nextEndDate,
      startTime: nextStartTime,
      endTime: nextEndTime,
    });
    if (validation.error) {
      res.status(400).json({ error: validation.error });
      return;
    }

    if (Array.isArray(allowedUpdates.subevents)) {
      for (const sub of allowedUpdates.subevents) {
        const subVal = validateAndComputeEventWorkload({
          startDate: sub.startDate || nextStartDate,
          endDate: sub.endDate || sub.startDate || nextEndDate,
          startTime: sub.startTime || '14:00',
          endTime: sub.endTime || '17:00',
        });
        if (subVal.error) {
          res.status(400).json({ error: `Subevento "${sub.title}": ${subVal.error}` });
          return;
        }
      }
    }

    Object.assign(evt, allowedUpdates);
    saveDb(db);
    res.json({ event: evt });
  });

  // Send announcement for event ("Enviar aviso")
  app.post('/api/events/:id/announce', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const evt = db.events.find((e) => e.id === req.params.id);
    if (!evt) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }
    if (authUser.role !== UserRole.Admin && evt.organizerId !== authUser.id) {
      res.status(403).json({ error: 'Sem permissão para enviar avisos deste evento.' });
      return;
    }
    const { message } = req.body as { message?: string };
    if (!message || !message.trim()) {
      res.status(400).json({ error: 'Escreva a mensagem do aviso.' });
      return;
    }

    const notification: NotificationItem = {
      id: `not-${Date.now()}`,
      category: 'Docentes',
      senderName: authUser.name,
      senderRole: authUser.role === UserRole.Admin ? 'Admin' : 'Docente',
      title: evt.title,
      message: message.trim(),
      timestamp: 'Agora mesmo',
      read: false,
      type: 'info',
    };
    db.notifications.unshift(notification);
    saveDb(db);
    res.status(201).json({ notification });
  });

  // Delete or Cancel event
  app.delete('/api/events/:id', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const idx = db.events.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }
    const evt = db.events[idx];
    if (authUser.role !== UserRole.Admin && evt.organizerId !== authUser.id) {
      res.status(403).json({ error: 'Sem permissão para remover este evento.' });
      return;
    }

    if (req.query.hard === 'true') {
      db.events.splice(idx, 1);
      db.registrations = db.registrations.filter((r) => r.eventId !== evt.id);
      saveDb(db);
      res.json({ deleted: true });
      return;
    }

    evt.status = EventStatus.Cancelado;
    db.notifications.unshift({
      id: `not-${Date.now()}`,
      category: 'Eventos',
      senderName: authUser.name,
      title: 'Evento cancelado',
      message: `O evento "${evt.title}" foi cancelado.`,
      timestamp: 'Agora mesmo',
      read: false,
      type: 'alert',
    });
    saveDb(db);
    res.json({ event: evt });
  });

  // Generate check-in attendance code
  app.post('/api/events/:id/generate-code', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const evt = db.events.find((e) => e.id === req.params.id);
    if (!evt) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }
    if (authUser.role !== UserRole.Admin && evt.organizerId !== authUser.id) {
      res.status(403).json({ error: 'Sem permissão para gerar código deste evento.' });
      return;
    }
    if (!evt.eventCode) {
      evt.eventCode = randomCode(5);
    }
    evt.status = EventStatus.EmAndamento;
    saveDb(db);
    res.json({ event: evt });
  });

  // Finish event
  app.post('/api/events/:id/finish', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const evt = db.events.find((e) => e.id === req.params.id);
    if (!evt) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }
    if (authUser.role !== UserRole.Admin && evt.organizerId !== authUser.id) {
      res.status(403).json({ error: 'Sem permissão para finalizar este evento.' });
      return;
    }
    if (!evt.eventCode) {
      evt.eventCode = randomCode(5);
    }
    evt.status = EventStatus.Finalizado;
    saveDb(db);
    res.json({ event: evt });
  });

  // Register in event (or subevent)
  app.post('/api/events/:id/register', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const { subeventId } = req.body as { subeventId?: string };
    const evt = db.events.find((e) => e.id === req.params.id);
    if (!evt) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }

    if (evt.institutionalOnly && authUser.role === UserRole.Externo) {
      res.status(403).json({
        error: 'Este evento é exclusivo para estudantes e docentes cadastrados no IFCE.',
      });
      return;
    }

    const existing = db.registrations.find(
      (r) =>
        r.eventId === evt.id &&
        r.userId === authUser.id &&
        (r.subeventId || undefined) === (subeventId || undefined) &&
        r.status !== 'cancelado'
    );
    if (existing) {
      res.status(409).json({ error: 'Você já possui inscrição ativa neste evento.' });
      return;
    }

    if (subeventId) {
      const sub = evt.subevents.find((s) => s.id === subeventId);
      if (!sub) {
        res.status(404).json({ error: 'Subevento não encontrado.' });
        return;
      }
      if (sub.registeredCount >= sub.maxSlots) {
        res.status(400).json({ error: 'Não há mais vagas disponíveis para este subevento.' });
        return;
      }
      sub.registeredCount += 1;
    } else {
      if (evt.registeredCount >= evt.maxSlots) {
        res.status(400).json({ error: 'Não há mais vagas disponíveis para este evento.' });
        return;
      }
      evt.registeredCount += 1;
    }

    const reg: Registration = {
      id: `reg-${Date.now()}`,
      eventId: evt.id,
      subeventId,
      userId: authUser.id,
      status: 'cadastrado',
      registeredAt: new Date().toISOString(),
    };
    db.registrations.unshift(reg);
    saveDb(db);
    res.status(201).json({ registration: reg, event: evt });
  });

  // Unregister from event
  app.delete('/api/events/:id/register', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const subeventId = req.query.subeventId as string | undefined;
    const evt = db.events.find((e) => e.id === req.params.id);
    if (!evt) {
      res.status(404).json({ error: 'Inscrição não encontrada.' });
      return;
    }
    const idx = db.registrations.findIndex(
      (r) =>
        r.eventId === evt.id &&
        r.userId === authUser.id &&
        (r.subeventId || undefined) === (subeventId || undefined) &&
        r.status !== 'cancelado'
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Inscrição ativa não encontrada.' });
      return;
    }
    db.registrations.splice(idx, 1);
    if (subeventId) {
      const sub = evt.subevents.find((s) => s.id === subeventId);
      if (sub && sub.registeredCount > 0) sub.registeredCount -= 1;
    } else if (evt.registeredCount > 0) {
      evt.registeredCount -= 1;
    }
    saveDb(db);
    res.json({ removed: true, event: evt });
  });

  // Participant validates attendance using event code -> auto-generates certificate code
  app.post('/api/registrations/:id/checkin', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const reg = db.registrations.find((r) => r.id === req.params.id);
    if (!reg) {
      res.status(404).json({ error: 'Inscrição não encontrada.' });
      return;
    }
    if (reg.userId !== authUser.id && authUser.role !== UserRole.Admin) {
      res.status(403).json({ error: 'Sem permissão para validar esta inscrição.' });
      return;
    }
    const evt = db.events.find((e) => e.id === reg.eventId);
    if (!evt) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }

    const { code } = req.body as { code: string };
    const cleanCode = (code || '').trim().toUpperCase();
    if (!evt.eventCode) {
      res.status(400).json({
        error: 'O organizador ainda não liberou o código de presença para este evento.',
      });
      return;
    }
    if (cleanCode !== evt.eventCode.toUpperCase()) {
      res.status(400).json({ error: 'Código de presença incorreto. Confira com o organizador.' });
      return;
    }

    reg.status = 'presente';
    reg.checkedInCode = evt.eventCode;
    reg.checkedInAt = new Date().toISOString();
    reg.certificateCode = `SEA-IFCE-2026-${evt.eventCode}-${Math.floor(1000 + Math.random() * 9000)}`;
    saveDb(db);
    res.json({ registration: reg });
  });

  // Organizer or Admin toggles attendee presence directly
  app.post('/api/registrations/:id/toggle-presence', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    const reg = db.registrations.find((r) => r.id === req.params.id);
    if (!reg) {
      res.status(404).json({ error: 'Inscrição não encontrada.' });
      return;
    }
    const evt = db.events.find((e) => e.id === reg.eventId);
    if (!evt) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }
    if (authUser.role !== UserRole.Admin && evt.organizerId !== authUser.id) {
      res.status(403).json({ error: 'Sem permissão para alterar presença neste evento.' });
      return;
    }

    if (reg.status === 'presente') {
      reg.status = 'cadastrado';
      reg.checkedInCode = undefined;
      reg.checkedInAt = undefined;
      reg.certificateCode = undefined;
    } else {
      const code = evt.eventCode || randomCode(5);
      evt.eventCode = code;
      reg.status = 'presente';
      reg.checkedInCode = code;
      reg.checkedInAt = new Date().toISOString();
      reg.certificateCode = `SEA-IFCE-2026-${code}-${Math.floor(1000 + Math.random() * 9000)}`;
    }
    saveDb(db);
    res.json({ registration: reg, event: evt });
  });

  // Mark notifications read
  app.post('/api/notifications/read', (req, res) => {
    const authUser = getAuthUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }
    db.notifications.forEach((n) => {
      n.read = true;
    });
    saveDb(db);
    res.json({ notifications: db.notifications });
  });

  // Vite middleware or production static serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`SEA IFCE server running on http://0.0.0.0:${port}`);
  });
}

startServer();
