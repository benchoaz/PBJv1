const axios = require('axios');

const API_BASE_URL = process.env.API_BASE_URL || 'http://api:8081';
const SURVEY_BASE_URL = process.env.SURVEY_BASE_URL || 'http://survey-service:3001';

const api = axios.create({ baseURL: API_BASE_URL, timeout: 25000 });
const surveyApi = axios.create({ baseURL: SURVEY_BASE_URL, timeout: 120000 });

async function getAuthStatus(telegramId) {
  const { data } = await api.get('/api/bot/auth/status', { params: { telegram_id: String(telegramId) } });
  return data;
}

async function requestOtp(telegramId, nipOrEmail) {
  const { data } = await api.post('/api/bot/auth/request-otp', {
    telegram_id: String(telegramId),
    nip_or_email: String(nipOrEmail),
  });
  return data;
}

async function verifyOtp(telegramId, otp) {
  const { data } = await api.post('/api/bot/auth/verify-otp', {
    telegram_id: String(telegramId),
    otp: String(otp),
  });
  return data;
}

async function setPin(telegramId, pin) {
  const { data } = await api.post('/api/bot/auth/set-pin', {
    telegram_id: String(telegramId),
    pin: String(pin),
  });
  return data;
}

async function verifyPin(telegramId, pin) {
  const { data } = await api.post('/api/bot/auth/verify-pin', {
    telegram_id: String(telegramId),
    pin: String(pin),
  });
  return data;
}

async function verifyPairToken(telegramId, pairToken) {
  const { data } = await api.post('/api/bot/auth/pair-verify', {
    telegram_id: String(telegramId),
    pair_token: String(pairToken),
  });
  return data;
}

async function requestReconnectOtp(telegramId) {
  const { data } = await api.post('/api/bot/auth/reconnect-otp', {
    telegram_id: String(telegramId),
  });
  return data;
}

async function getSavedSirup(satkerId, tahun) {
  const { data } = await api.get('/api/sirup/saved', { params: { satker_id: satkerId, tahun } });
  return data;
}

async function getDpaAccounts(satkerId, tahun) {
  const { data } = await api.get('/api/dpa/accounts', { params: { satker_id: satkerId, tahun } });
  return data;
}

async function getRakAccounts(satkerId, tahun) {
  const { data } = await api.get('/api/rak/accounts', { params: { satker_id: satkerId, tahun } });
  return data;
}

async function getProjects() {
  const { data } = await api.get('/api/projects');
  return data;
}

async function updateProject(id, payload) {
  const { data } = await api.put(`/api/projects/${id}`, payload);
  return data;
}

async function runSurvey(payload) {
  const { data } = await surveyApi.post('/api/survey/run', payload);
  return data;
}

async function getSurveyStatus(jobId) {
  const { data } = await surveyApi.get(`/api/survey/status/${jobId}`);
  return data;
}

async function evaluateDistance(payload) {
  const { data } = await api.post('/api/dss/evaluate-distance', payload);
  return data;
}

async function renderPdf(html) {
  const { data } = await surveyApi.post('/render-pdf', { html }, { responseType: 'arraybuffer' });
  return Buffer.from(data);
}

module.exports = {
  api,
  surveyApi,
  getAuthStatus,
  requestOtp,
  verifyOtp,
  setPin,
  verifyPin,
  verifyPairToken,
  requestReconnectOtp,
  getSavedSirup,
  getDpaAccounts,
  getRakAccounts,
  getProjects,
  updateProject,
  runSurvey,
  getSurveyStatus,
  evaluateDistance,
  renderPdf,
};
