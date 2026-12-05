const supabaseConfig = window.EGOS_SUPABASE_CONFIG || {};
const supabaseConfigReady = typeof supabaseConfig.url === 'string'
  && supabaseConfig.url.startsWith('https://')
  && !supabaseConfig.url.includes('YOUR_')
  && typeof supabaseConfig.anonKey === 'string'
  && supabaseConfig.anonKey.length > 10
  && !supabaseConfig.anonKey.includes('YOUR_');
const supabaseClient = supabaseConfigReady && window.supabase?.createClient
  ? window.supabase.createClient(supabaseConfig.url, supabaseConfig.anonKey)
  : null;

function geolocationIsAvailable() {
  return Boolean(navigator.geolocation) && (window.isSecureContext
    || ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname));
}

function geolocationErrorMessage(error) {
  const messages = {
    1:'Разрешите доступ к местоположению в браузере и включите геолокацию в настройках устройства.',
    2:'Местоположение не определилось. Проверьте GPS, Wi-Fi и системную геолокацию Windows.',
    3:'Поиск местоположения занял слишком много времени. Проверьте связь и попробуйте ещё раз.'
  };
  return messages[error?.code] || 'Не удалось определить местоположение.';
}

function requestCurrentPosition({highAccuracy = true, timeout = 15_000, maximumAge = 60_000} = {}) {
  if (!navigator.geolocation) return Promise.reject({code:0});
  if (!geolocationIsAvailable()) return Promise.reject({code:-1});
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, error => {
      if (highAccuracy && error.code !== 1 && error.code !== -1) {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy:false,
          timeout,
          maximumAge
        });
        return;
      }
      reject(error);
    }, {enableHighAccuracy:highAccuracy, timeout, maximumAge});
  });
}

async function reverseGeocodeCoordinates(latitude, longitude) {
  try {
    const params = new URLSearchParams({
      lat:String(latitude),
      lon:String(longitude),
      format:'jsonv2',
      addressdetails:'1',
      'accept-language':'ru'
    });
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
      headers:{Accept:'application/json'},
      signal:AbortSignal.timeout(12_000)
    });
    if (!response.ok) throw new Error(`OpenStreetMap returned HTTP ${response.status}`);
    const result = await response.json();
    const address = result.address || {};
    const city = address.city || address.town || address.village || address.municipality
      || address.county || address.hamlet || '';
    const road = address.road || address.pedestrian || address.path || '';
    const house = address.house_number || '';
    const district = address.suburb || address.neighbourhood || '';
    const state = address.state || address.region || '';
    const countryCode = typeof address.country_code === 'string' ? address.country_code.toUpperCase() : '';
    const displayName = typeof result.display_name === 'string' ? result.display_name : '';
    const cityName = city || displayName.split(',')[0]?.trim() || '';
    const streetAddress = [road, house].filter(Boolean).join(', ');
    const addressLabel = [streetAddress, district, cityName, state].filter(Boolean).join(', ')
      || displayName || `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
    if (cityName) return {city:cityName, countryCode, country:address.country || '', admin1:state, addressLabel};
  } catch (error) {
    console.warn('Nominatim reverse geocoding failed, trying fallback.', error);
  }

  const params = new URLSearchParams({
    latitude:String(latitude),
    longitude:String(longitude),
    localityLanguage:'ru'
  });
  const response = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?${params}`, {
    signal:AbortSignal.timeout(12_000)
  });
  if (!response.ok) throw new Error(`Fallback geocoding returned HTTP ${response.status}`);
  const result = await response.json();
  const city = result.city || result.locality || result.principalSubdivision || '';
  const addressLabel = [result.street, result.locality, result.city, result.principalSubdivision]
    .filter((value, index, values) => value && values.indexOf(value) === index)
    .join(', ') || `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  if (!city) throw new Error('Не удалось определить название местоположения.');
  return {
    city,
    countryCode:typeof result.countryCode === 'string' ? result.countryCode.toUpperCase() : '',
    country:result.countryName || '',
    admin1:result.principalSubdivision || '',
    addressLabel
  };
}

const navButtons = document.querySelectorAll('[data-page]');
const pages = document.querySelectorAll('.page');
const crumb = document.getElementById('crumb');
const splitNav = document.getElementById('splitNav');
const overviewAccountName = document.getElementById('overviewAccountName');
const homeDate = document.getElementById('homeDate');

function renderHomeDate() {
  if (!homeDate) return;
  homeDate.textContent = new Intl.DateTimeFormat('ru-RU', {
    weekday:'long', day:'numeric', month:'long', year:'numeric'
  }).format(new Date()).toLocaleUpperCase('ru-RU');
}
renderHomeDate();
window.setInterval(renderHomeDate, 60_000);

function setOptionalText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function setOverviewAccountName(name) {
  const firstName = name.trim().split(/\s+/)[0];
  if (overviewAccountName) overviewAccountName.textContent = firstName || 'друг';
}

function showPage(pageId) {
  pages.forEach(page => page.classList.toggle('active-page', page.id === pageId));
  document.querySelectorAll('.split-link').forEach(button => {
    button.classList.toggle('active', button.dataset.page === pageId);
    button.setAttribute('aria-current', button.dataset.page === pageId ? 'page' : 'false');
  });
  updateSplitNav();
  const names = {overview:'Главная',routes:'Маршруты',fields:'Мои поля',weather:'Погода',analytics:'Аналитика',assistant:'AI Planer'};
  if (crumb) crumb.textContent = names[pageId] || 'Главная';
  window.scrollTo({top:0, behavior:'smooth'});
}
navButtons.forEach(button => button.addEventListener('click', () => {
  if (button.dataset.page) showPage(button.dataset.page);
  if (button.hasAttribute('data-add-field')) openFieldDialog();
  if (button.hasAttribute('data-add-route')) document.getElementById('routeOrigin')?.focus();
}));

// Split navigation: the active and hovered links gently open space around themselves.
const splitLinks = [...document.querySelectorAll('.split-link')];
let splitHover = -1;
function updateSplitNav() {
  const active = Math.max(0, splitLinks.findIndex(link => link.classList.contains('active')));
  const focus = splitHover >= 0 ? splitHover : active;
  splitLinks.forEach((link, index) => {
    const distance = Math.abs(index - focus);
    const shift = index < focus ? -1 : 1;
    const amount = distance === 0 ? 0 : Math.max(0, 7 - (distance - 1) * 3);
    link.style.transform = `translateX(${shift * amount}px)`;
  });
}
splitLinks.forEach((link, index) => {
  link.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { splitHover = index; updateSplitNav(); } });
  link.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { splitHover = -1; updateSplitNav(); } });
  link.addEventListener('focus', () => { splitHover = index; updateSplitNav(); });
  link.addEventListener('blur', () => { splitHover = -1; updateSplitNav(); });
});
updateSplitNav();

// Expanded account menu: status, theme, profile actions and press-and-hold sign out.
const accountTrigger = document.getElementById('accountTrigger');
const accountPopover = document.getElementById('accountPopover');
const accountClose = document.getElementById('accountClose');
function closeAccountMenu() {
  if (accountPopover) accountPopover.hidden = true;
  accountTrigger?.setAttribute('aria-expanded', 'false');
}
function openAccountMenu() {
  if (!accountPopover) return;
  accountPopover.hidden = false;
  accountTrigger?.setAttribute('aria-expanded', 'true');
}
accountTrigger?.addEventListener('click', () => accountPopover?.hidden ? openAccountMenu() : closeAccountMenu());
accountClose?.addEventListener('click', closeAccountMenu);
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#accountDock')) closeAccountMenu();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeAccountMenu();
});
let accountStatus = localStorage.getItem('egos-account-status') || 'online';
function setAccountStatus(status) {
  accountStatus = status;
  localStorage.setItem('egos-account-status', status);
  document.querySelectorAll('.status-choice').forEach(btn => btn.classList.toggle('active', btn.dataset.status === status));
  const presence = document.querySelector('.account-presence');
  if (presence) presence.dataset.status = status;
  const large = document.querySelector('.account-presence-large');
  if (large) large.dataset.status = status;
}
setAccountStatus(accountStatus);
document.querySelectorAll('.status-choice').forEach(btn => btn.addEventListener('click', () => setAccountStatus(btn.dataset.status)));
function showAccountNotice(message) {
  let toast = document.getElementById('egosToast');
  if (!toast) { toast = document.createElement('div'); toast.id = 'egosToast'; toast.className = 'egos-toast'; document.body.appendChild(toast); }
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(showAccountNotice.timer);
  showAccountNotice.timer = window.setTimeout(() => toast.classList.remove('visible'), 2400);
}
const demoAccounts = {
  personal:{name:'Алекс Морган',email:'alex.morgan@egos.demo',city:'Кокшетау',place:'Акмолинская область',country:'Казахстан',countryCode:'KZ',latitude:53.2833,longitude:69.3833,timezone:'Asia/Almaty'},
  farm:{name:'Fieldwork Studio',email:'team@fieldwork.demo',city:'Астана',place:'Астана',country:'Казахстан',countryCode:'KZ',latitude:51.1694,longitude:71.4491,timezone:'Asia/Almaty'},
  lab:{name:'EGOS Research',email:'lab@egos.demo',city:'Алматы',place:'Алматинская область',country:'Казахстан',countryCode:'KZ',latitude:43.2389,longitude:76.8897,timezone:'Asia/Almaty'}
};
const savedDemoProfiles = JSON.parse(localStorage.getItem('egos-demo-profiles') || '{}');
function accountInitials(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length > 1
    ? parts.slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase()
    : Array.from(name.trim()).slice(0, 2).join('').toUpperCase();
}
Object.keys(demoAccounts).forEach(id => {
  const saved = savedDemoProfiles[id];
  if (saved) {
    demoAccounts[id].name = saved.name || demoAccounts[id].name;
    demoAccounts[id].email = saved.email || demoAccounts[id].email;
    demoAccounts[id].city = saved.city || demoAccounts[id].city;
    demoAccounts[id].place = saved.place || demoAccounts[id].place;
    demoAccounts[id].country = saved.country || demoAccounts[id].country;
    demoAccounts[id].countryCode = saved.countryCode || demoAccounts[id].countryCode;
    demoAccounts[id].latitude = Number.isFinite(saved.latitude) ? saved.latitude : null;
    demoAccounts[id].longitude = Number.isFinite(saved.longitude) ? saved.longitude : null;
    demoAccounts[id].timezone = saved.timezone || demoAccounts[id].timezone;
  }
  demoAccounts[id].initials = accountInitials(demoAccounts[id].name);
});
let activeDemoAccount = localStorage.getItem('egos-demo-account') || 'personal';
const switchList = document.getElementById('accountSwitchList');
document.getElementById('switchAccountButton')?.addEventListener('click',()=>{if(switchList)switchList.hidden=!switchList.hidden;});
document.getElementById('switchBack')?.addEventListener('click',()=>{if(switchList)switchList.hidden=true;});
function selectDemoAccount(id, announce=true){
  const account=demoAccounts[id]; if(!account)return;
  activeDemoAccount=id;
  localStorage.setItem('egos-demo-account',id);
  setOverviewAccountName(account.name);
  document.querySelector('.account-identity strong').textContent=account.name;
  document.querySelector('.account-identity small').textContent=account.email;
  document.getElementById('accountLocation').textContent=[account.city,account.place,account.country].filter(Boolean).join(' · ');
  document.querySelector('.account-avatar-large').childNodes[0].textContent=account.initials;
  document.querySelector('.account-trigger .avatar').textContent=account.initials;
  document.querySelectorAll('.switch-account-option').forEach(option=>{
    const optionAccount=demoAccounts[option.dataset.switchId];
    option.classList.toggle('active',option.dataset.switchId===id);
    if(optionAccount){
      option.querySelector('b').textContent=optionAccount.name;
      option.querySelector('small').textContent=optionAccount.email;
      option.querySelector(':scope > span:first-child').textContent=optionAccount.initials;
    }
  });
  if(switchList)switchList.hidden=true;
  if(announce) showAccountNotice(`Переключено на ${account.name} · демо`);
}
document.querySelectorAll('.switch-account-option').forEach(option=>option.addEventListener('click',()=>{
  selectDemoAccount(option.dataset.switchId);
  loadLocationData(demoAccounts[option.dataset.switchId]);
  loadFieldData();
}));
selectDemoAccount(activeDemoAccount, false);
const profileDialog = document.getElementById('profileDialog');
const profileForm = document.getElementById('profileForm');
const profileError = document.getElementById('profileError');
const profileCountry = document.getElementById('profileCountry');
const profileCity = document.getElementById('profileCity');
const citySuggestions = document.getElementById('citySuggestions');
const citySearchStatus = document.getElementById('citySearchStatus');
const countryDisplayNames = new Intl.DisplayNames(['ru'], {type:'region'});
const selectableCountryCodes = [
  'KZ','RU','KG','UZ','US','GB','TR','DE','FR','IT','ES','AE',
  'CN','JP','CA','IN','AU','NL','PL','KR','CH','CZ','TH','EG'
];
let selectedLocation = null;
let citySearchTimer = null;
let citySearchController = null;
let weatherController = null;
let analyticsController = null;
let analyticsClimateData = null;
let analyticsClimateLocation = null;

function countryName(code) {
  try {
    return countryDisplayNames.of(code) || code;
  } catch {
    return code;
  }
}

function populateCountryOptions(select) {
  selectableCountryCodes.forEach(code => select.add(new Option(countryName(code), code)));
}

function ensureCountryOption(select, code) {
  if (!/^[A-Z]{2}$/.test(code)) return;
  if (![...select.options].some(option => option.value === code)) {
    select.add(new Option(countryName(code), code));
  }
}

populateCountryOptions(profileCountry);
profileCountry.addEventListener('change', () => {
  selectedLocation = null;
  profileCity.value = '';
  profileCity.disabled = !profileCountry.value;
  profileCity.placeholder = profileCountry.value ? 'Начните вводить название' : 'Сначала выберите страну';
  citySuggestions.replaceChildren();
  citySuggestions.hidden = true;
  profileCity.setAttribute('aria-expanded', 'false');
  citySearchStatus.textContent = profileCountry.value ? 'Введите название города.' : 'Сначала выберите страну.';
  if (citySearchController) citySearchController.abort();
});
const authDialog = document.getElementById('authDialog');
const authForm = document.getElementById('authForm');
const authMessage = document.getElementById('authMessage');
const authNameField = document.getElementById('authNameField');
const authNameInput = document.getElementById('authName');
const authSubmit = document.getElementById('authSubmit');
const interestSurvey = document.getElementById('interestSurvey');
const interestCard = document.getElementById('interestCard');
const interestImage = document.getElementById('interestImage');
const interestTopic = document.getElementById('interestTopic');
const interestTitle = document.getElementById('interestTitle');
const interestProgress = document.getElementById('interestProgress');
const interestActions = document.getElementById('interestActions');
const interestComplete = document.getElementById('interestComplete');
const interestCards = [
  {topic:'Музыка', title:'Живые концерты и музыкальные открытия', image:'https://images.unsplash.com/photo-1501386761578-eac5c94b800a?auto=format&fit=crop&w=960&q=85'},
  {topic:'История', title:'Исторические места и древние цивилизации', image:'https://images.unsplash.com/photo-1564399579883-451a5d44ec08?auto=format&fit=crop&w=960&q=85'},
  {topic:'Природа', title:'Горы, леса и прогулки на природе', image:'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=960&q=85'},
  {topic:'Путешествия', title:'Новые города и необычные маршруты', image:'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=960&q=85'},
  {topic:'Архитектура', title:'Здания с интересным дизайном', image:'https://images.unsplash.com/photo-1487958449943-2429e8be8625?auto=format&fit=crop&w=960&q=85'},
  {topic:'Наука', title:'Эксперименты и открытия', image:'https://images.unsplash.com/photo-1532094349884-543bc11b234d?auto=format&fit=crop&w=960&q=85'}
];
const signupLocationFields = document.getElementById('signupLocationFields');
const signupCountry = document.getElementById('signupCountry');
const signupCityInput = document.getElementById('signupCity');
const signupCitySuggestions = document.getElementById('signupCitySuggestions');
const signupCityStatus = document.getElementById('signupCityStatus');
const signupDetectLocation = document.getElementById('signupDetectLocation');
let signupSelectedLocation = null;
let signupCitySearchTimer = null;
let signupCitySearchController = null;
populateCountryOptions(signupCountry);
signupCountry.value = 'KZ';

function resetSignupLocation() {
  if (signupCitySearchTimer) window.clearTimeout(signupCitySearchTimer);
  if (signupCitySearchController) signupCitySearchController.abort();
  signupCountry.value = 'KZ';
  signupCityInput.value = '';
  signupCityInput.disabled = false;
  signupCitySuggestions.replaceChildren();
  signupCitySuggestions.hidden = true;
  signupCityInput.setAttribute('aria-expanded', 'false');
  signupCityStatus.textContent = 'Город нужен для рекомендаций и маршрутов.';
  signupSelectedLocation = null;
}

signupCountry.addEventListener('change', () => {
  signupSelectedLocation = null;
  signupCityInput.value = '';
  signupCityInput.disabled = !signupCountry.value;
  signupCityInput.placeholder = signupCountry.value ? 'Начните вводить название' : 'Сначала выберите страну';
  signupCitySuggestions.replaceChildren();
  signupCitySuggestions.hidden = true;
  signupCityInput.setAttribute('aria-expanded', 'false');
  signupCityStatus.textContent = signupCountry.value ? 'Введите название города.' : 'Сначала выберите страну.';
  if (signupCitySearchController) signupCitySearchController.abort();
});

async function searchSignupCities(query) {
  if (!signupCountry.value) {
    signupCityStatus.textContent = 'Сначала выберите страну.';
    return;
  }
  const countryCode = signupCountry.value;
  const controller = new AbortController();
  signupCitySearchController = controller;
  signupCityStatus.textContent = 'Ищем города…';
  signupCitySuggestions.replaceChildren();
  signupCitySuggestions.hidden = true;
  signupCityInput.setAttribute('aria-expanded', 'false');
  try {
    const results = await fetchCitiesByCountry(query, countryCode, controller.signal);
    if (controller.signal.aborted || query !== signupCityInput.value.trim()
      || countryCode !== signupCountry.value) return;
    if (!results.length) {
      signupCityStatus.textContent = `В стране «${countryName(countryCode)}» города не найдены.`;
      return;
    }
    results.forEach(result => {
      signupCitySuggestions.append(createCitySuggestion(result, location => {
        signupSelectedLocation = location;
        signupCityInput.value = location.name;
        signupCitySuggestions.replaceChildren();
        signupCitySuggestions.hidden = true;
        signupCityInput.setAttribute('aria-expanded', 'false');
        signupCityStatus.textContent = `Выбран город: ${location.name}, ${location.country}.`;
      }));
    });
    signupCitySuggestions.hidden = false;
    signupCityInput.setAttribute('aria-expanded', 'true');
    signupCityStatus.textContent = 'Выберите город из списка.';
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error('Open-Meteo signup city search failed.', error);
    signupCityStatus.textContent = 'Не удалось загрузить список городов. Проверьте интернет или выберите другое название.';
  }
}

signupCityInput.addEventListener('input', () => {
  signupSelectedLocation = null;
  if (signupCitySearchTimer) window.clearTimeout(signupCitySearchTimer);
  if (signupCitySearchController) signupCitySearchController.abort();
  const query = signupCityInput.value.trim();
  signupCitySuggestions.replaceChildren();
  signupCitySuggestions.hidden = true;
  signupCityInput.setAttribute('aria-expanded', 'false');
  if (!signupCountry.value) {
    signupCityStatus.textContent = 'Сначала выберите страну.';
    return;
  }
  if (query.length < 2) {
    signupCityStatus.textContent = 'Введите не менее двух символов.';
    return;
  }
  signupCityStatus.textContent = 'Подготовка поиска…';
  signupCitySearchTimer = window.setTimeout(() => searchSignupCities(query), 300);
});
signupCityInput.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    signupCitySuggestions.hidden = true;
    signupCityInput.setAttribute('aria-expanded', 'false');
  }
});

signupDetectLocation.addEventListener('click', () => {
  if (!geolocationIsAvailable()) {
    signupCityStatus.textContent = window.isSecureContext
      ? 'Браузер не поддерживает определение местоположения.'
      : 'GPS доступен только через HTTPS или localhost. Откройте сайт через https:// или Live Server на localhost.';
    return;
  }
  signupDetectLocation.disabled = true;
  signupCityStatus.textContent = 'Запрашиваем разрешение на местоположение…';
  requestCurrentPosition({highAccuracy:false, timeout:15_000}).then(async position => {
    try {
      const located = await reverseGeocodeCoordinates(position.coords.latitude, position.coords.longitude);
      const city = located.city;
      const countryCode = located.countryCode;
      if (!city || !countryCode) throw new Error('Не удалось определить город или страну по координатам.');
      ensureCountryOption(signupCountry, countryCode);
      signupCountry.value = countryCode;
      signupSelectedLocation = {
        name:city,
        country:located.country || countryName(countryCode),
        countryCode,
        admin1:located.admin1,
        latitude:position.coords.latitude,
        longitude:position.coords.longitude,
        timezone:'auto'
      };
      signupCityInput.value = city;
      signupCityInput.disabled = false;
      signupCityStatus.textContent = `Определено: ${city}, ${signupSelectedLocation.country}. Проверьте и продолжите.`;
    } catch (error) {
      console.error('Unable to reverse-geocode the signup location.', error);
      signupCityStatus.textContent = error.message || 'Не удалось определить город. Выберите его вручную.';
    } finally {
      signupDetectLocation.disabled = false;
    }
  }).catch(error => {
    if (error.code === -1) {
      signupCityStatus.textContent = 'GPS доступен только через HTTPS или localhost.';
    } else {
      signupCityStatus.textContent = `${geolocationErrorMessage(error)} Выберите город вручную.`;
    }
    signupDetectLocation.disabled = false;
  });
});

let interestIndex = 0;
let interestScores = {};
let interestPointer = null;
let interestAdvancing = false;
let supabaseUser = null;
let supabaseProfile = null;
let authMode = 'signin';
let profileLoadUserId = null;

function getSupabaseProfileErrorMessage(error) {
  const message = error?.message || '';
  if (/schema cache/i.test(message) && /profiles/i.test(message)) {
    return 'Таблица или поля профиля не найдены в Supabase. Выполните весь файл supabase/schema.sql в SQL Editor, затем обновите страницу.';
  }
  return message || 'ошибка Supabase';
}

function syncAuthMenu() {
  const authenticated = Boolean(supabaseUser);
  const authMenuButton = document.getElementById('authMenuButton');
  const accountPlan = document.querySelector('.account-plan');
  if (authMenuButton) authMenuButton.hidden = !supabaseClient || authenticated;
  document.getElementById('switchAccountButton').hidden = Boolean(supabaseClient && authenticated);
  document.getElementById('signOutButton').hidden = Boolean(supabaseClient && !authenticated);
  if (authenticated && switchList) switchList.hidden = true;
  const footerMode = document.querySelector('#accountMenuFooter span');
  if (footerMode) footerMode.textContent = authenticated ? 'SUPABASE' : 'ДЕМО-РЕЖИМ';
  if (accountPlan) accountPlan.textContent = authenticated ? 'SUPABASE · АККАУНТ' : 'DEMO · Управляющий';
}

function renderSupabaseProfile() {
  if (!supabaseUser) return;
  const fullName = supabaseProfile?.full_name || supabaseUser.user_metadata?.full_name || supabaseUser.email?.split('@')[0] || 'Профиль EGOS';
  const initials = accountInitials(fullName);
  setOverviewAccountName(fullName);
  document.querySelector('.account-identity strong').textContent = fullName;
  document.querySelector('.account-identity small').textContent = supabaseUser.email || '';
  document.getElementById('accountLocation').textContent = [supabaseProfile?.city, supabaseProfile?.place, supabaseProfile?.country].filter(Boolean).join(' · ') || 'Добавьте город и регион';
  document.querySelector('.account-avatar-large').childNodes[0].textContent = initials;
  document.querySelector('.account-trigger .avatar').textContent = initials;
  syncAuthMenu();
  initializeRouteTopicsFromProfile();
}

function getUserLocationMetadata(user) {
  const metadata = user.user_metadata || {};
  const latitude = metadata.latitude;
  const longitude = metadata.longitude;
  const countryCode = typeof metadata.country_code === 'string' ? metadata.country_code.toUpperCase() : '';
  if (typeof metadata.city !== 'string' || !metadata.city.trim()
    || typeof metadata.country !== 'string' || !metadata.country.trim()
    || !/^[A-Z]{2}$/.test(countryCode)
    || typeof latitude !== 'number' || latitude < -90 || latitude > 90
    || typeof longitude !== 'number' || longitude < -180 || longitude > 180) return null;
  return {
    city:metadata.city.trim(),
    place:typeof metadata.place === 'string' ? metadata.place : '',
    country:metadata.country,
    country_code:countryCode,
    latitude,
    longitude,
    timezone:typeof metadata.timezone === 'string' ? metadata.timezone : 'auto'
  };
}

async function loadSupabaseProfile(user) {
  if (profileLoadUserId === user.id) return;
  profileLoadUserId = user.id;
  try {
    const {data, error} = await supabaseClient
      .from('profiles')
      .select('full_name, city, place, country, country_code, latitude, longitude, timezone')
      .eq('id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      supabaseProfile = data;
      const metadataLocation = getUserLocationMetadata(user);
      if (!data.city && metadataLocation) {
        const {data:updatedProfile, error:updateError} = await supabaseClient
          .from('profiles')
          .upsert({
            id:user.id,
            full_name:data.full_name || user.user_metadata?.full_name || '',
            ...metadataLocation,
            updated_at:new Date().toISOString()
          }, {onConflict:'id'})
          .select('full_name, city, place, country, country_code, latitude, longitude, timezone')
          .single();
        if (updateError) throw updateError;
        supabaseProfile = updatedProfile;
      }
    } else {
      const metadataLocation = getUserLocationMetadata(user);
      const initialProfile = {
        id: user.id,
        full_name: user.user_metadata?.full_name || '',
        ...(metadataLocation || {
          city:'',
          place:'',
          country:'',
          country_code:'',
          latitude:null,
          longitude:null,
          timezone:null
        })
      };
      const {data:createdProfile, error:createError} = await supabaseClient
        .from('profiles')
        .upsert(initialProfile, {onConflict:'id'})
        .select('full_name, city, place, country, country_code, latitude, longitude, timezone')
        .single();
      if (createError) throw createError;
      supabaseProfile = createdProfile;
    }
    renderSupabaseProfile();
    loadLocationData(supabaseProfile);
    renderTodayFieldActivities();
  } catch (error) {
    profileLoadUserId = null;
    console.error('Unable to load the Supabase profile.', error);
    showAccountNotice(`Не удалось загрузить профиль: ${getSupabaseProfileErrorMessage(error)}`);
  }
}

function openAuthDialog() {
  if (!supabaseClient) {
    showAccountNotice(supabaseConfigReady
      ? 'Не загрузилась библиотека Supabase. Обновите страницу и проверьте подключение к интернету.'
      : 'Сначала добавьте URL проекта и публичный ключ в supabase-config.js.');
    return;
  }
  closeAccountMenu();
  authMessage.textContent = '';
  authDialog.showModal();
}

function setAuthMode(mode) {
  authMode = mode;
  const signingUp = mode === 'signup';
  interestSurvey.hidden = !signingUp;
  signupLocationFields.hidden = !signingUp;
  signupCountry.disabled = !signingUp;
  signupCountry.required = signingUp;
  signupCityInput.disabled = !signingUp || !signupCountry.value;
  signupCityInput.required = signingUp;
  if (signingUp) {
    resetInterestSurvey();
    resetSignupLocation();
  }
  authNameField.hidden = !signingUp;
  authNameInput.required = signingUp;
  document.getElementById('authPassword').autocomplete = signingUp ? 'new-password' : 'current-password';
  document.getElementById('authDialogTitle').textContent = signingUp ? 'Создать аккаунт' : 'Вход';
  document.getElementById('authIntro').textContent = signingUp
    ? 'Создайте аккаунт, укажите город и пройдите мини-тест интересов.'
    : 'Войдите, чтобы синхронизировать профиль с Supabase.';
  authSubmit.textContent = signingUp ? 'Зарегистрироваться' : 'Войти';
  document.getElementById('authModeToggle').textContent = signingUp ? 'Уже есть аккаунт? Войти' : 'Нет аккаунта? Создать';
  authMessage.textContent = '';
}

function renderInterestCard() {
  const card = interestCards[interestIndex];
  if (!card) {
    interestCard.hidden = true;
    interestActions.hidden = true;
    interestComplete.hidden = false;
    interestProgress.textContent = 'Готово';
    return;
  }
  interestCard.hidden = false;
  interestActions.hidden = false;
  interestComplete.hidden = true;
  interestImage.src = card.image;
  interestImage.alt = card.title;
  interestTopic.textContent = card.topic;
  interestTitle.textContent = card.title;
  interestProgress.textContent = `${interestIndex + 1} из ${interestCards.length}`;
  interestCard.style.transform = '';
  interestCard.style.opacity = '';
}

function resetInterestSurvey() {
  interestIndex = 0;
  interestScores = Object.fromEntries(interestCards.map(card => [card.topic, 0]));
  interestAdvancing = false;
  renderInterestCard();
}

function answerInterest(liked) {
  if (interestAdvancing) return;
  const card = interestCards[interestIndex];
  if (!card) return;
  if (liked) interestScores[card.topic] += 1;
  interestIndex += 1;
  renderInterestCard();
}

function finishInterestSwipe(event) {
  if (interestAdvancing || !interestPointer || event.pointerId !== interestPointer.id) return;
  const distance = event.clientX - interestPointer.startX;
  interestPointer = null;
  interestCard.style.transition = 'transform .18s ease, opacity .18s ease';
  if (distance > 70) {
    interestAdvancing = true;
    interestCard.style.transform = 'translateX(110%) rotate(9deg)';
    interestCard.style.opacity = '0';
    window.setTimeout(() => { interestAdvancing = false; answerInterest(true); }, 150);
  } else if (distance < -70) {
    interestAdvancing = true;
    interestCard.style.transform = 'translateX(-110%) rotate(-9deg)';
    interestCard.style.opacity = '0';
    window.setTimeout(() => { interestAdvancing = false; answerInterest(false); }, 150);
  } else {
    interestCard.style.transform = '';
  }
}

interestCard?.addEventListener('pointerdown', event => {
  if (interestAdvancing || event.pointerType === 'mouse' && event.button !== 0) return;
  interestPointer = {id:event.pointerId,startX:event.clientX};
  interestCard.style.transition = 'none';
  interestCard.setPointerCapture(event.pointerId);
});
interestCard?.addEventListener('pointermove', event => {
  if (!interestPointer || event.pointerId !== interestPointer.id) return;
  const distance = event.clientX - interestPointer.startX;
  interestCard.style.transform = `translateX(${distance}px) rotate(${distance * 0.035}deg)`;
});
interestCard?.addEventListener('pointerup', finishInterestSwipe);
interestCard?.addEventListener('pointercancel', event => {
  if (interestPointer?.id !== event.pointerId) return;
  interestPointer = null;
  interestCard.style.transform = '';
});
interestCard?.addEventListener('keydown', event => {
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    answerInterest(true);
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    answerInterest(false);
  }
});
document.getElementById('interestLike')?.addEventListener('click', () => answerInterest(true));
document.getElementById('interestSkip')?.addEventListener('click', () => answerInterest(false));

function restoreDemoAccount() {
  supabaseUser = null;
  supabaseProfile = null;
  profileLoadUserId = null;
  selectDemoAccount(activeDemoAccount, false);
  syncAuthMenu();
  loadLocationData(demoAccounts[activeDemoAccount]);
  loadFieldData();
}

if (supabaseClient) {
  syncAuthMenu();
  supabaseClient.auth.onAuthStateChange((event, session) => {
    window.setTimeout(() => {
      if (session?.user) {
        const newUser = supabaseUser?.id !== session.user.id;
        supabaseUser = session.user;
        if (newUser) {
          supabaseProfile = null;
          profileLoadUserId = null;
        }
        renderSupabaseProfile();
        loadFieldData();
        if (newUser || !supabaseProfile) loadSupabaseProfile(session.user);
        if (event === 'SIGNED_IN' && authDialog.open) authDialog.close();
      } else {
        restoreDemoAccount();
      }
    }, 0);
  });
} else {
  syncAuthMenu();
  if (supabaseConfigReady) console.error('Supabase SDK did not load; check the CDN connection.');
}

document.getElementById('authMenuButton')?.addEventListener('click', openAuthDialog);
document.getElementById('authClose')?.addEventListener('click', () => authDialog.close());
document.getElementById('authModeToggle')?.addEventListener('click', () => setAuthMode(authMode === 'signin' ? 'signup' : 'signin'));
authDialog?.addEventListener('click', event => { if (event.target === authDialog) authDialog.close(); });
authForm?.addEventListener('submit', async event => {
  event.preventDefault();
  if (!supabaseClient || !authForm.reportValidity()) return;
  if (authMode === 'signup' && interestIndex < interestCards.length) {
    authMessage.textContent = 'Пройдите мини-тест: оцените все карточки свайпом или кнопками.';
    interestCard.focus();
    return;
  }
  if (authMode === 'signup'
    && (!signupSelectedLocation
      || signupSelectedLocation.name !== signupCityInput.value.trim()
      || signupSelectedLocation.countryCode !== signupCountry.value)) {
    authMessage.textContent = 'Выберите город из списка или определите местоположение автоматически.';
    signupCityInput.focus();
    return;
  }
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  authSubmit.disabled = true;
  authMessage.textContent = 'Подключаемся к Supabase…';
  try {
    if (authMode === 'signup') {
      const {data, error} = await supabaseClient.auth.signUp({
        email,
        password,
        options: {
          data:{
            full_name:authNameInput.value.trim(),
            interests:interestScores,
            city:signupSelectedLocation.name,
            place:signupSelectedLocation.admin1,
            country:signupSelectedLocation.country,
            country_code:signupSelectedLocation.countryCode,
            latitude:signupSelectedLocation.latitude,
            longitude:signupSelectedLocation.longitude,
            timezone:signupSelectedLocation.timezone
          }
        }
      });
      if (error) throw error;
      if (data.session) {
        authDialog.close();
        showAccountNotice('Аккаунт создан. Профиль синхронизируется с Supabase.');
      } else {
        authMessage.textContent = 'Аккаунт создан. Проверьте почту и подтвердите адрес, затем войдите.';
      }
    } else {
      const {error} = await supabaseClient.auth.signInWithPassword({email,password});
      if (error) throw error;
      authDialog.close();
      showAccountNotice('Вы вошли. Загружаем профиль из Supabase.');
    }
  } catch (error) {
    console.error('Supabase authentication failed.', error);
    authMessage.textContent = error.message || 'Не удалось выполнить запрос Supabase. Проверьте настройки проекта.';
  } finally {
    authSubmit.disabled = false;
  }
});

function getStoredLocation(account) {
  const countryCode = (account.countryCode || account.country_code || '').toUpperCase();
  const latitude = account.latitude;
  const longitude = account.longitude;
  if (!account.city || !countryCode || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return {
    name:account.city,
    country:account.country || countryName(countryCode),
    countryCode,
    admin1:account.place || '',
    latitude,
    longitude,
    timezone:account.timezone || 'auto'
  };
}

async function fetchCitiesByCountry(query, countryCode, signal) {
  const params = new URLSearchParams({
    name:query,
    count:'20',
    language:'ru',
    format:'json',
    countryCode
  });
  const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`, {signal});
  if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`);
  const data = await response.json();
  return (data.results || []).filter(result => result.country_code?.toUpperCase() === countryCode);
}

function cityLocationFromResult(result) {
  return {
    name:result.name,
    country:result.country || countryName(result.country_code),
    countryCode:result.country_code.toUpperCase(),
    admin1:result.admin1 || '',
    latitude:result.latitude,
    longitude:result.longitude,
    timezone:result.timezone || 'auto'
  };
}

function createCitySuggestion(result, onSelect) {
  const option = document.createElement('button');
  option.type = 'button';
  option.className = 'city-suggestion';
  option.setAttribute('role', 'option');
  option.textContent = [result.name, result.admin1].filter(Boolean).join(' · ');
  option.addEventListener('click', () => onSelect(cityLocationFromResult(result)));
  return option;
}

async function searchCities(query) {
  if (!profileCountry.value) {
    citySearchStatus.textContent = 'Сначала выберите страну.';
    return;
  }
  const controller = new AbortController();
  citySearchController = controller;
  const countryCode = profileCountry.value;
  citySearchStatus.textContent = 'Ищем города…';
  citySuggestions.replaceChildren();
  citySuggestions.hidden = true;
  profileCity.setAttribute('aria-expanded', 'false');
  try {
    const results = await fetchCitiesByCountry(query, countryCode, controller.signal);
    if (controller.signal.aborted || query !== profileCity.value.trim() || countryCode !== profileCountry.value) return;
    if (!results.length) {
      citySearchStatus.textContent = `В стране «${countryName(countryCode)}» города не найдены.`;
      return;
    }
    results.forEach(result => {
      const option = createCitySuggestion(result, location => {
        selectedLocation = location;
        profileCity.value = location.name;
        citySuggestions.replaceChildren();
        citySuggestions.hidden = true;
        profileCity.setAttribute('aria-expanded', 'false');
        citySearchStatus.textContent = 'Город выбран из списка Open-Meteo.';
      });
      citySuggestions.append(option);
    });
    citySuggestions.hidden = false;
    profileCity.setAttribute('aria-expanded', 'true');
    citySearchStatus.textContent = 'Выберите подходящий город из списка.';
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error('Open-Meteo city search failed.', error);
    citySearchStatus.textContent = 'Не удалось загрузить список городов. Проверьте подключение и попробуйте ещё раз.';
  }
}

profileCity.addEventListener('input', () => {
  selectedLocation = null;
  if (citySearchTimer) window.clearTimeout(citySearchTimer);
  if (citySearchController) citySearchController.abort();
  const query = profileCity.value.trim();
  citySuggestions.replaceChildren();
  citySuggestions.hidden = true;
  profileCity.setAttribute('aria-expanded', 'false');
  if (!profileCountry.value) {
    citySearchStatus.textContent = 'Сначала выберите страну.';
    return;
  }
  if (query.length < 2) {
    citySearchStatus.textContent = 'Введите не менее двух символов.';
    return;
  }
  citySearchStatus.textContent = 'Подготовка поиска…';
  citySearchTimer = window.setTimeout(() => searchCities(query), 300);
});
profileCity.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    citySuggestions.hidden = true;
    profileCity.setAttribute('aria-expanded', 'false');
  }
});

async function persistProfileLocation(location) {
  if (supabaseClient && supabaseUser) {
    const updatedProfile = {
      id:supabaseUser.id,
      full_name:document.getElementById('profileName').value.trim()
        || supabaseProfile?.full_name
        || supabaseUser.user_metadata?.full_name
        || '',
      city:location.name,
      place:location.admin1 || '',
      country:location.country || countryName(location.countryCode),
      country_code:location.countryCode,
      latitude:location.latitude,
      longitude:location.longitude,
      timezone:location.timezone || 'auto',
      updated_at:new Date().toISOString()
    };
    const {data, error} = await supabaseClient
      .from('profiles')
      .upsert(updatedProfile, {onConflict:'id'})
      .select('full_name, city, place, country, country_code, latitude, longitude, timezone')
      .single();
    if (error) throw error;
    supabaseProfile = data;
    await supabaseClient.auth.updateUser({
      data:{
        city:data.city,
        place:data.place,
        country:data.country,
        country_code:data.country_code,
        latitude:data.latitude,
        longitude:data.longitude,
        timezone:data.timezone
      }
    });
  } else {
    const updated = {
      ...demoAccounts[activeDemoAccount],
      city:location.name,
      place:location.admin1 || '',
      country:location.country || countryName(location.countryCode),
      countryCode:location.countryCode,
      latitude:location.latitude,
      longitude:location.longitude,
      timezone:location.timezone || 'auto'
    };
    const profilesToSave = {...savedDemoProfiles, [activeDemoAccount]:updated};
    localStorage.setItem('egos-demo-profiles', JSON.stringify(profilesToSave));
    Object.assign(savedDemoProfiles, {[activeDemoAccount]:updated});
    demoAccounts[activeDemoAccount] = updated;
  }
  renderSupabaseProfile();
  loadLocationData(location);
  renderTodayFieldActivities();
}

document.getElementById('profileUseLocation')?.addEventListener('click', () => {
  const button = document.getElementById('profileUseLocation');
  if (!geolocationIsAvailable()) {
    citySearchStatus.textContent = window.isSecureContext
      ? 'Браузер не поддерживает определение местоположения.'
      : 'GPS доступен только через HTTPS или localhost.';
    return;
  }
  button.disabled = true;
  citySearchStatus.textContent = 'Запрашиваем GPS и определяем город…';
  requestCurrentPosition({highAccuracy:true, timeout:15_000}).then(async position => {
    try {
      const located = await reverseGeocodeCoordinates(position.coords.latitude, position.coords.longitude);
      if (!located.countryCode) throw new Error('Не удалось определить страну по координатам.');
      const location = {
        name:located.city,
        country:located.country || countryName(located.countryCode),
        countryCode:located.countryCode,
        admin1:located.admin1,
        latitude:position.coords.latitude,
        longitude:position.coords.longitude,
        timezone:'auto'
      };
      ensureCountryOption(profileCountry, located.countryCode);
      profileCountry.value = located.countryCode;
      profileCity.value = located.city;
      profileCity.disabled = false;
      selectedLocation = location;
      await persistProfileLocation(location);
      citySearchStatus.textContent = `Сохранено: ${located.city}, ${location.country}. Погода обновлена.`;
    } catch (error) {
      console.error('Unable to save GPS profile location.', error);
      citySearchStatus.textContent = error.message || 'Не удалось определить город и сохранить местоположение.';
      profileError.textContent = 'Разрешение GPS получено, но сохранять местоположение не удалось. Проверьте интернет и повторите попытку.';
      profileError.hidden = false;
    } finally {
      button.disabled = false;
    }
  }).catch(error => {
    citySearchStatus.textContent = geolocationErrorMessage(error);
    button.disabled = false;
  });
});

function openProfileDialog() {
  if (supabaseConfigReady && !supabaseClient) {
    openAuthDialog();
    return;
  }
  if (supabaseClient && !supabaseUser) {
    setAuthMode('signin');
    openAuthDialog();
    return;
  }
  const account = supabaseUser
    ? {name:supabaseProfile?.full_name || supabaseUser.user_metadata?.full_name || '',email:supabaseUser.email || '',city:supabaseProfile?.city || '',place:supabaseProfile?.place || '',country:supabaseProfile?.country || '',countryCode:supabaseProfile?.country_code || '',latitude:supabaseProfile?.latitude,longitude:supabaseProfile?.longitude,timezone:supabaseProfile?.timezone}
    : demoAccounts[activeDemoAccount];
  if(!account || !profileDialog)return;
  document.getElementById('profileName').value=account.name;
  document.getElementById('profileEmail').value=account.email;
  const storedLocation=getStoredLocation(account);
  const countryCode=(account.countryCode || account.country_code || storedLocation?.countryCode || 'KZ').toUpperCase();
  ensureCountryOption(profileCountry,countryCode);
  profileCountry.value=countryCode;
  profileCity.value=account.city;
  profileCity.disabled=!countryCode;
  profileCity.placeholder=countryCode ? 'Начните вводить название' : 'Сначала выберите страну';
  selectedLocation=storedLocation?.countryCode === countryCode ? storedLocation : null;
  citySuggestions.replaceChildren();
  citySuggestions.hidden=true;
  citySearchStatus.textContent=selectedLocation ? 'Сохранённый город выбран.' : countryCode ? 'Введите название города.' : 'Сначала выберите страну.';
  if (!selectedLocation && account.city && countryCode) searchCities(account.city);
  profileError.hidden=true;
  closeAccountMenu();
  profileDialog.showModal();
}
document.getElementById('editProfileButton')?.addEventListener('click',openProfileDialog);
document.getElementById('profileClose')?.addEventListener('click',()=>profileDialog.close());
document.getElementById('profileCancel')?.addEventListener('click',()=>profileDialog.close());
profileDialog?.addEventListener('click',event=>{if(event.target===profileDialog)profileDialog.close();});
profileForm?.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!profileForm.reportValidity())return;
  if(!selectedLocation || selectedLocation.name !== profileCity.value.trim() || selectedLocation.countryCode !== profileCountry.value){
    profileError.textContent='Выберите город из списка подсказок, чтобы сохранить его страну и координаты.';
    profileError.hidden=false;
    profileCity.focus();
    if (profileCity.value.trim().length >= 2 && profileCountry.value) searchCities(profileCity.value.trim());
    return;
  }
  const updated={
    name:document.getElementById('profileName').value.trim(),
    email:document.getElementById('profileEmail').value.trim(),
    city:selectedLocation.name,
    place:selectedLocation.admin1 || '',
    country:selectedLocation.country || countryName(selectedLocation.countryCode),
    countryCode:selectedLocation.countryCode,
    latitude:selectedLocation.latitude,
    longitude:selectedLocation.longitude,
    timezone:selectedLocation.timezone
  };
  if(supabaseClient && supabaseUser){
    profileError.hidden=true;
    let profileSaved=false;
    try{
      const profileUpdate={id:supabaseUser.id,full_name:updated.name,city:updated.city,place:updated.place,country:updated.country,country_code:updated.countryCode,latitude:updated.latitude,longitude:updated.longitude,timezone:updated.timezone,updated_at:new Date().toISOString()};
      const {data,error}=await supabaseClient
        .from('profiles')
        .upsert(profileUpdate,{onConflict:'id'})
        .select('full_name, city, place, country, country_code, latitude, longitude, timezone')
        .single();
      if(error)throw error;
      supabaseProfile=data;
      profileSaved=true;
      let emailNeedsConfirmation=false;
      if(updated.email.toLowerCase()!==(supabaseUser.email || '').toLowerCase()){
        const {data:userData,error:emailError}=await supabaseClient.auth.updateUser({email:updated.email});
        if(emailError)throw emailError;
        if(userData.user)supabaseUser=userData.user;
        emailNeedsConfirmation=true;
      }
      renderSupabaseProfile();
      profileDialog.close();
      loadLocationData(updated);
      renderTodayFieldActivities();
      showAccountNotice(emailNeedsConfirmation
        ? 'Профиль сохранён. Подтвердите новый email по ссылке из письма.'
        : 'Профиль сохранён в Supabase.');
    }catch(error){
      console.error('Unable to save the Supabase profile.',error);
      const errorMessage=getSupabaseProfileErrorMessage(error);
      profileError.textContent=profileSaved
        ? `Профиль сохранён, но email не обновлён: ${errorMessage}`
        : `Не удалось сохранить данные: ${errorMessage}`;
      profileError.hidden=false;
    }
    return;
  }
  const profilesToSave={...savedDemoProfiles,[activeDemoAccount]:updated};
  try{
    localStorage.setItem('egos-demo-profiles',JSON.stringify(profilesToSave));
  }catch(error){
    console.error('Unable to save the EGOS profile.',error);
    profileError.textContent='Не удалось сохранить профиль в этом браузере. Проверьте доступное место и настройки хранилища.';
    profileError.hidden=false;
    return;
  }
  Object.assign(savedDemoProfiles[activeDemoAccount]||(savedDemoProfiles[activeDemoAccount]={}),updated);
  Object.assign(demoAccounts[activeDemoAccount],updated,{initials:accountInitials(updated.name)});
  selectDemoAccount(activeDemoAccount,false);
  profileDialog.close();
  loadLocationData(updated);
  renderTodayFieldActivities();
  showAccountNotice('Профиль сохранён в этом браузере.');
});

function describeWeather(code) {
  const descriptions = {
    0:'Ясно',1:'Преимущественно ясно',2:'Переменная облачность',3:'Пасмурно',
    45:'Туман',48:'Изморозь и туман',51:'Лёгкая морось',53:'Морось',55:'Сильная морось',
    56:'Ледяная морось',57:'Сильная ледяная морось',61:'Небольшой дождь',63:'Дождь',
    65:'Сильный дождь',66:'Ледяной дождь',67:'Сильный ледяной дождь',71:'Небольшой снег',
    73:'Снег',75:'Сильный снег',77:'Снежные зёрна',80:'Небольшие ливни',81:'Ливни',
    82:'Сильные ливни',85:'Снегопад',86:'Сильный снегопад',95:'Гроза',
    96:'Гроза с градом',99:'Сильная гроза с градом'
  };
  return descriptions[code] || 'Переменная погода';
}

function weatherSymbol(code, isDay) {
  if (code === 0) return [isDay ? '☀' : '☾', ''];
  if (code === 1 || code === 2) return [isDay ? '☀' : '☾', '☁'];
  if (code === 3 || code === 45 || code === 48) return ['☁', ''];
  if ([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code)) return ['🌧', ''];
  if ([71,73,75,77,85,86].includes(code)) return ['❄', ''];
  if ([95,96,99].includes(code)) return ['⛈', ''];
  return ['☁', ''];
}

function setWeatherIcon(iconId, cloudId, code, isDay) {
  const [mainIcon, cloudIcon] = weatherSymbol(code, isDay);
  const icon = document.getElementById(iconId);
  const cloud = document.getElementById(cloudId);
  if (icon?.firstChild) icon.firstChild.textContent = mainIcon;
  if (cloud) cloud.textContent = cloudIcon;
}

function setWeatherLocation(location) {
  const title = [location.city || location.name, location.country].filter(Boolean).join(', ');
  const overviewLocation = document.getElementById('overviewWeatherLocation');
  const pageLocation = document.getElementById('weatherLocationPill');
  if (title) {
    if (overviewLocation) overviewLocation.textContent = title;
    if (pageLocation) pageLocation.textContent = `⌖ ${title}`;
  } else {
    if (overviewLocation) overviewLocation.textContent = 'Город не выбран';
    if (pageLocation) pageLocation.textContent = '⌖ Город не выбран';
  }
}

function setWeatherStatus(message) {
  setOptionalText('weatherStatusOverview', message);
  setOptionalText('weatherStatusPage', message);
}

async function resolveWeatherCoordinates(location, signal) {
  const hasCoordinates = location.latitude !== null && location.latitude !== undefined && location.latitude !== ''
    && location.longitude !== null && location.longitude !== undefined && location.longitude !== '';
  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  if (hasCoordinates && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180) {
    return {latitude, longitude};
  }
  const city = location.city || location.name;
  if (!city) throw new Error('В профиле не указан город.');
  const params = new URLSearchParams({
    name:[city, location.country || location.place].filter(Boolean).join(', '),
    count:'1',
    language:'ru',
    format:'json'
  });
  const countryCode = location.countryCode || location.country_code;
  if (countryCode) params.set('countryCode', countryCode);
  const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`, {signal});
  if (!response.ok) throw new Error(`Open-Meteo geocoding returned HTTP ${response.status}`);
  const data = await response.json();
  const result = data.results?.[0];
  if (!result) throw new Error('Open-Meteo не нашёл координаты города из профиля.');
  return {latitude:result.latitude, longitude:result.longitude};
}

function renderWeatherForecast(data, location) {
  const current = data.current;
  const daily = data.daily;
  if (!current || !daily?.time?.length) throw new Error('Ответ Open-Meteo не содержит текущую погоду или прогноз.');
  const temperature = Math.round(current.temperature_2m);
  const feelsLike = Math.round(current.apparent_temperature);
  const humidity = Math.round(current.relative_humidity_2m);
  const wind = Math.round(current.wind_speed_10m);
  const code = Number(current.weather_code);
  const isDay = Number(current.is_day) === 1;
  const description = describeWeather(code);
  const rainChance = daily.precipitation_probability_max?.[0];
  setOptionalText('overviewTemperature', temperature);
  setOptionalText('overviewWeatherDescription', description);
  setOptionalText('overviewFeelsLike', feelsLike);
  setOptionalText('overviewWind', wind);
  setOptionalText('overviewHumidity', humidity);
  setOptionalText('overviewRainChance', Number.isFinite(rainChance) ? Math.round(rainChance) : '—');
  setOptionalText('weatherPageTemperature', temperature);
  setOptionalText('weatherPageDescription', description);
  setOptionalText('weatherPageSummary', `Текущая погода в ${location.city || location.name || 'выбранном городе'}.`);
  setOptionalText('weatherPageFeelsLike', feelsLike);
  setOptionalText('weatherPageWind', wind);
  setOptionalText('weatherPageHumidity', humidity);
  const date = new Date(`${daily.time[0]}T12:00:00`);
  setOptionalText('weatherPageDate', new Intl.DateTimeFormat('ru-RU', {
    weekday:'long', day:'numeric', month:'long'
  }).format(date).toLocaleUpperCase('ru-RU'));
  setWeatherIcon('overviewWeatherIcon', 'overviewWeatherIconCloud', code, isDay);
  setWeatherIcon('weatherPageIcon', 'weatherPageIconCloud', code, isDay);
  setOptionalText('travelWeatherTemp', `${temperature}°C`);
  setOptionalText('travelWeatherDescription', `${description} · ветер ${wind} км/ч`);
  const weatherBars = document.getElementById('travelWeatherBars');
  if (weatherBars) {
    weatherBars.replaceChildren();
    daily.time.slice(0, 5).forEach((day, index) => {
      const item = document.createElement('div');
      const bar = document.createElement('i');
      const label = document.createElement('span');
      const max = Math.round(daily.temperature_2m_max[index]);
      bar.style.height = `${Math.max(20, Math.min(100, 30 + (max + 10) * 2))}%`;
      label.textContent = index === 0
        ? 'СЕГ'
        : new Intl.DateTimeFormat('ru-RU', {weekday:'short'}).format(new Date(`${day}T12:00:00`)).replace('.', '').toLocaleUpperCase('ru-RU');
      item.append(bar, label);
      weatherBars.append(item);
    });
  }
  daily.time.slice(0, 5).forEach((day, index) => {
    const dayDate = new Date(`${day}T12:00:00`);
    const dayCode = Number(daily.weather_code[index]);
    const dayRain = daily.precipitation_probability_max?.[index];
    document.getElementById(`forecastDay${index}`).textContent = index === 0
      ? 'СЕГОДНЯ'
      : new Intl.DateTimeFormat('ru-RU', {weekday:'short'}).format(dayDate).replace('.', '').toLocaleUpperCase('ru-RU');
    document.getElementById(`forecastIcon${index}`).textContent = weatherSymbol(dayCode, 1)[0];
    document.getElementById(`forecastHigh${index}`).textContent = `${Math.round(daily.temperature_2m_max[index])}°`;
    document.getElementById(`forecastLow${index}`).textContent = `${Math.round(daily.temperature_2m_min[index])}°`;
    document.getElementById(`forecastRain${index}`).textContent = Number.isFinite(dayRain) ? `Осадки ${Math.round(dayRain)}%` : 'Осадки —';
  });
}

async function loadWeatherForLocation(location) {
  if (weatherController) weatherController.abort();
  const controller = new AbortController();
  weatherController = controller;
  setWeatherLocation(location || {});
  const city = location?.city || location?.name;
  if (!city) {
    setWeatherStatus('Укажите город в профиле, чтобы загрузить погоду.');
    setOptionalText('overviewWeatherDescription', 'Город не выбран');
    setOptionalText('weatherPageDescription', 'Город не выбран');
    return;
  }
  setWeatherStatus('Open-Meteo · загружаем текущую погоду и прогноз…');
  try {
    const coordinates = await resolveWeatherCoordinates(location, controller.signal);
    const params = new URLSearchParams({
      latitude:String(coordinates.latitude),
      longitude:String(coordinates.longitude),
      current:'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m',
      daily:'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone:location.timezone || 'auto',
      forecast_days:'5',
      wind_speed_unit:'kmh'
    });
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {signal:controller.signal});
    if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`);
    const data = await response.json();
    if (controller.signal.aborted) return;
    renderWeatherForecast(data, location);
    const updatedAt = new Intl.DateTimeFormat('ru-RU', {hour:'2-digit', minute:'2-digit'}).format(new Date());
    setWeatherStatus(`Open-Meteo · данные обновлены в ${updatedAt}`);
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error('Unable to load Open-Meteo weather.', error);
    setOptionalText('overviewWeatherDescription', 'Погода временно недоступна');
    setOptionalText('weatherPageDescription', 'Погода временно недоступна');
    setOptionalText('weatherPageSummary', 'Не удалось получить текущие условия и прогноз.');
    setWeatherStatus('Не удалось загрузить данные Open-Meteo. Проверьте подключение и повторите попытку.');
  }
}

const routeTopicLabels = {
  history:'История',
  music:'Музыка',
  nature:'Природа',
  travel:'Путешествия',
  architecture:'Архитектура',
  science:'Наука'
};
const routeTopicInputs = [...document.querySelectorAll('input[name="topic"]')];
const routeForm = document.getElementById('routeForm');
const routeOriginInput = document.getElementById('routeOrigin');
const routeError = document.getElementById('routeError');
const routeSubmit = document.getElementById('routeSubmit');
const routePlaceCountInput = document.getElementById('routePlaceCount');
const routeDurationList = document.getElementById('routeDurationList');
let routeOriginCoordinates = null;
let routeTopicsTouched = false;
let latestRoutePlan = null;

function renderRouteDurationInputs() {
  if (!routeDurationList) return;
  const count = Math.max(1, Math.min(8, Number(routePlaceCountInput?.value) || 1));
  routeDurationList.replaceChildren();
  const legend = document.createElement('legend');
  legend.textContent = 'Время на каждое место, мин';
  const items = document.createElement('div');
  items.className = 'route-duration-items';
  for (let index = 0; index < count; index += 1) {
    const label = document.createElement('label');
    label.htmlFor = `routeVisitDuration${index + 1}`;
    label.append(document.createTextNode(`Место ${index + 1}`));
    const input = document.createElement('input');
    input.id = `routeVisitDuration${index + 1}`;
    input.name = `visitDuration${index + 1}`;
    input.type = 'number';
    input.min = '5';
    input.max = '360';
    input.step = '5';
    input.value = '45';
    input.required = true;
    input.setAttribute('aria-label', `Время посещения места ${index + 1}, минут`);
    label.append(input);
    items.append(label);
  }
  routeDurationList.append(legend, items);
}
routePlaceCountInput?.addEventListener('change', renderRouteDurationInputs);
routePlaceCountInput?.addEventListener('input', renderRouteDurationInputs);
renderRouteDurationInputs();

const guestPlaceCatalog = [
  {value:'hall', name:'Зал домбры', visitMinutes:20},
  {value:'workshop', name:'Мастерская', visitMinutes:5},
  {value:'gallery', name:'Фотогалерея', visitMinutes:15}
];
const guestTimeLimitInput = document.getElementById('guestTimeLimit');
const guestPlaceCards = document.getElementById('guestPlaceCards');
const guestPlanResult = document.getElementById('guestPlanResult');
const guestPlanRecommendation = document.getElementById('guestPlanRecommendation');

function getGuestPlanSelection() {
  const selectedValues = new Set([...guestPlaceCards?.querySelectorAll('input[type="checkbox"]:checked') || []]
    .map(input => input.value));
  return guestPlaceCatalog.filter(place => selectedValues.has(place.value));
}

function calculateGuestPlan(places) {
  const visitMinutes = places.reduce((total, place) => total + place.visitMinutes, 0);
  const transferMinutes = Math.max(0, places.length - 1) * 5;
  return {visitMinutes, transferMinutes, totalMinutes:visitMinutes + transferMinutes};
}

function renderGuestPlan() {
  if (!guestPlanResult || !guestPlanRecommendation) return;
  const limit = Number(guestTimeLimitInput?.value);
  const places = getGuestPlanSelection();
  guestPlaceCards?.querySelectorAll('.guest-place-card').forEach(card => {
    const checkbox = card.querySelector('input');
    card.classList.toggle('is-selected', Boolean(checkbox?.checked));
  });
  guestPlanRecommendation.replaceChildren();
  guestPlanRecommendation.hidden = true;

  if (!Number.isInteger(limit) || limit <= 0) {
    guestPlanResult.textContent = 'Введите целый положительный лимит времени.';
    return;
  }
  if (!places.length) {
    guestPlanResult.textContent = 'Площадки не выбраны. Добавьте хотя бы одну площадку.';
    return;
  }

  const current = calculateGuestPlan(places);
  const difference = limit - current.totalMinutes;
  const selectedText = places.map(place => `${place.name} — ${place.visitMinutes} мин`).join(' · ');
  const resultText = difference >= 0
    ? `Выбрано: ${selectedText}. Визиты: ${current.visitMinutes} мин. Переходы: ${current.transferMinutes} мин. Итог: ${current.totalMinutes} мин. Останется ${difference} мин.`
    : `Выбрано: ${selectedText}. Визиты: ${current.visitMinutes} мин. Переходы: ${current.transferMinutes} мин. Итог: ${current.totalMinutes} мин. Превышение: ${Math.abs(difference)} мин.`;
  guestPlanResult.textContent = resultText;

  if (difference < 0) {
    const candidates = places
      .filter(place => places.length > 1)
      .map(place => {
        const remaining = places.filter(candidate => candidate.value !== place.value);
        return {removed:place, places:remaining, plan:calculateGuestPlan(remaining)};
      })
      .filter(candidate => candidate.plan.totalMinutes <= limit && candidate.places.length >= 1)
      .sort((left, right) => right.plan.totalMinutes - left.plan.totalMinutes);
    const best = candidates[0];
    if (!best) {
      guestPlanRecommendation.textContent = 'Убрать одну площадку недостаточно, чтобы уложиться в лимит. Увеличьте лимит или уберите площадки вручную.';
      guestPlanRecommendation.hidden = false;
      return;
    }
    const afterText = best.places.map(place => place.name).join(', ');
    guestPlanRecommendation.textContent = `Предложение: убрать «${best.removed.name}». После этого: ${best.plan.visitMinutes} мин визитов + ${best.plan.transferMinutes} мин переходов = ${best.plan.totalMinutes} мин. Останется ${limit - best.plan.totalMinutes} мин.`;
    const confirmButton = document.createElement('button');
    confirmButton.type = 'button';
    confirmButton.className = 'guest-plan-confirm primary-button';
    confirmButton.textContent = `Подтвердить вариант: ${afterText}`;
    confirmButton.addEventListener('click', () => {
      const checkbox = guestPlaceCards?.querySelector(`input[value="${best.removed.value}"]`);
      if (checkbox) checkbox.checked = false;
      renderGuestPlan();
    });
    guestPlanRecommendation.append(' ', confirmButton);
    guestPlanRecommendation.hidden = false;
  }
}

guestTimeLimitInput?.addEventListener('input', renderGuestPlan);
guestPlaceCards?.addEventListener('change', renderGuestPlan);
renderGuestPlan();

function getRouteInterestScores() {
  const saved = supabaseUser?.user_metadata?.interests;
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return saved;
}

function initializeRouteTopicsFromProfile() {
  if (routeTopicsTouched) return;
  const scores = getRouteInterestScores();
  const selected = routeTopicInputs
    .filter(input => Number(scores[routeTopicLabels[input.value]]) > 0)
    .map(input => input.value);
  routeTopicInputs.forEach(input => {
    input.checked = selected.length ? selected.includes(input.value) : true;
  });
}

routeTopicInputs.forEach(input => input.addEventListener('change', () => {
  routeTopicsTouched = true;
}));
initializeRouteTopicsFromProfile();

function isValidRouteCoordinates(position) {
  const latitude = Number(position?.latitude);
  const longitude = Number(position?.longitude);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function updateRoutePlannerOrigin(location) {
  if (!routeOriginInput || routeOriginInput.dataset.userEdited === 'true') return;
  const city = [location?.city, location?.country].filter(Boolean).join(', ');
  if (city) routeOriginInput.value = city;
  routeOriginCoordinates = isValidRouteCoordinates(location)
    ? {latitude:Number(location.latitude), longitude:Number(location.longitude)}
    : null;
}

routeOriginInput?.addEventListener('input', () => {
  routeOriginInput.dataset.userEdited = 'true';
  routeOriginCoordinates = null;
});

document.getElementById('routeUseLocation')?.addEventListener('click', () => {
  const locateButton = document.getElementById('routeUseLocation');
  if (!geolocationIsAvailable()) {
    routeError.textContent = window.isSecureContext
      ? 'Браузер не поддерживает определение местоположения.'
      : 'GPS доступен только через HTTPS или localhost. Откройте сайт через https:// или Live Server на localhost.';
    routeError.hidden = false;
    return;
  }
  locateButton.disabled = true;
  requestCurrentPosition({highAccuracy:true, timeout:15_000}).then(async position => {
    routeOriginCoordinates = {
      latitude:position.coords.latitude,
      longitude:position.coords.longitude
    };
    routeOriginInput.value = 'Моё местоположение';
    routeOriginInput.dataset.userEdited = 'true';
    routeError.hidden = true;
    try {
      const located = await reverseGeocodeCoordinates(position.coords.latitude, position.coords.longitude);
      if (located.countryCode) {
        await persistProfileLocation({
          name:located.city,
          country:located.country || countryName(located.countryCode),
          countryCode:located.countryCode,
          admin1:located.admin1,
          latitude:position.coords.latitude,
          longitude:position.coords.longitude,
          timezone:'auto'
        });
      }
    } catch (error) {
      console.warn('Unable to save current GPS position as profile location.', error);
    }
    locateButton.disabled = false;
  }).catch(error => {
    routeError.textContent = geolocationErrorMessage(error);
    routeError.hidden = false;
    locateButton.disabled = false;
  });
});

function formatRouteDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours} ч ${remainder ? `${remainder} мин` : ''}`.trim() : `${remainder} мин`;
}

function formatRoutePlaceCount(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const noun = mod10 === 1 && mod100 !== 11
    ? 'место'
    : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'места' : 'мест';
  return `${count} ${noun}`;
}

function formatRouteMoney(amount, currency) {
  return new Intl.NumberFormat('ru-RU', {
    style:'currency',
    currency,
    maximumFractionDigits:0
  }).format(amount);
}

function formatRouteDistance(meters) {
  const value = Number(meters);
  if (!Number.isFinite(value) || value <= 0) return 'расстояние не определено';
  return value >= 1000
    ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)} км`
    : `${Math.round(value)} м`;
}

function appendRouteText(parent, tagName, text, className = '') {
  const element = document.createElement(tagName);
  element.textContent = text;
  if (className) element.className = className;
  parent.append(element);
  return element;
}

const routeHistoryStorageKey = 'egos-route-history';

function getRouteHistoryOwner() {
  if (supabaseUser?.id) return supabaseUser.id;
  return `demo-${activeDemoAccount}`;
}

function getRouteHistory() {
  try {
    const all = JSON.parse(localStorage.getItem(routeHistoryStorageKey) || '{}');
    return Array.isArray(all[getRouteHistoryOwner()]) ? all[getRouteHistoryOwner()] : [];
  } catch {
    return [];
  }
}

function saveRouteHistory(history) {
  try {
    const all = JSON.parse(localStorage.getItem(routeHistoryStorageKey) || '{}');
    all[getRouteHistoryOwner()] = history.slice(-200);
    localStorage.setItem(routeHistoryStorageKey, JSON.stringify(all));
  } catch (error) {
    console.error('Unable to save route history.', error);
  }
  renderTravelAnalytics();
}

function recordPlannedRoute(plan) {
  const history = getRouteHistory();
  const routeId = `${Date.now()}-${plan.summary.totalMinutes}`;
  history.push({
    id:routeId,
    visitedAt:new Date().toISOString(),
    status:'planned',
    origin:plan.origin.label,
    budget:plan.summary.budget,
    currency:plan.summary.currency,
    totalMinutes:plan.summary.totalMinutes,
    totalMeters:plan.summary.totalMeters,
    places:plan.places.map(place => ({
      name:place.name,
      address:place.address,
      topic:place.topic,
      estimatedCost:place.estimatedCost,
      visited:false
    }))
  });
  saveRouteHistory(history);
  return routeId;
}

function renderRoutePlan(plan) {
  const result = document.getElementById('routeResult');
  const empty = document.getElementById('routeEmpty');
  latestRoutePlan = plan;
  result.replaceChildren();
  empty.hidden = true;
  result.hidden = false;
  const routeId = recordPlannedRoute(plan);

  if (plan.routeGeometry && window.L) {
    const mapElement = document.createElement('div');
    mapElement.id = 'routeMap';
    mapElement.className = 'route-map';
    mapElement.setAttribute('aria-label', 'Интерактивная карта маршрута');
    result.append(mapElement);
    window.requestAnimationFrame(() => {
      const points = Array.isArray(plan.routeGeometry)
        ? plan.routeGeometry.filter(point =>
          Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude))
        : [];
      const boundsPoints = points.map(point => [point.latitude, point.longitude]);
      const map = window.L.map(mapElement, {scrollWheelZoom:false}).setView(
        plan.origin?.coordinates
          ? [plan.origin.coordinates.latitude, plan.origin.coordinates.longitude]
          : boundsPoints[0] || [51.128,71.430],
        12
      );
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom:19,
        attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(map);
      if (boundsPoints.length) {
        window.L.polyline(boundsPoints, {color:'#416b3d',weight:4,opacity:.85}).addTo(map);
        map.fitBounds(boundsPoints, {padding:[24,24]});
      }
      if (plan.origin?.coordinates) {
        window.L.marker([plan.origin.coordinates.latitude, plan.origin.coordinates.longitude])
          .addTo(map)
          .bindPopup('<strong>Старт и возврат</strong>');
      }
      plan.places.forEach((place, index) => {
        if (!place.coordinates) return;
        const popup = [
          `<strong>${index + 1}. ${place.name}</strong>`,
          place.address ? `<br>${place.address}` : '',
          `<br>${place.priceLabel}`,
          place.openNow !== null
            ? `<br>${place.openNow ? 'Сейчас открыто' : 'Сейчас закрыто'}`
            : ''
        ].join('');
        window.L.marker([place.coordinates.latitude, place.coordinates.longitude])
          .addTo(map)
          .bindPopup(popup);
      });
    });
  } else if (plan.mapEmbedUrl) {
    const mapFrame = document.createElement('iframe');
    mapFrame.className = 'route-map';
    mapFrame.src = plan.mapEmbedUrl;
    mapFrame.title = 'Карта маршрута';
    mapFrame.loading = 'lazy';
    mapFrame.setAttribute('allowfullscreen', '');
    result.append(mapFrame);
  }

  const summary = plan.summary;
  const placeSummary = plan.places.length < summary.requestedPlaceCount
    ? `Подобрано ${formatRoutePlaceCount(plan.places.length)} из ${summary.requestedPlaceCount} запрошенных за отведённое время`
    : formatRoutePlaceCount(plan.places.length);
  appendRouteText(result, 'p',
    `${placeSummary} · ${formatRouteDuration(summary.totalMinutes)} · круговой маршрут`,
    'route-result-summary');
  appendRouteText(result, 'p',
    `В пути всего ${formatRouteDuration(summary.travelMinutes)} (возвращение — ${summary.returnMinutes} мин), на посещения ${formatRouteDuration(summary.visitMinutes)}. Старт: ${plan.origin.label}.`,
    'route-result-meta');
  if (summary.totalMeters > 0) {
    appendRouteText(result, 'p',
      `Общее расстояние маршрута: ${formatRouteDistance(summary.totalMeters)}.`,
      'route-result-budget');
  }
  if (summary.unknownPriceCount === 0) {
    appendRouteText(result, 'p',
      `Ориентировочная сумма по данным Google: ${formatRouteMoney(summary.knownEstimatedCost, summary.currency)} из бюджета ${formatRouteMoney(summary.budget, summary.currency)}.`,
      'route-result-budget');
  } else if (summary.knownEstimatedCost > 0) {
    appendRouteText(result, 'p',
      `Известные ценовые ориентиры: ${formatRouteMoney(summary.knownEstimatedCost, summary.currency)} из бюджета ${formatRouteMoney(summary.budget, summary.currency)}; цена ${summary.unknownPriceCount} мест неизвестна.`,
      'route-result-budget');
  } else {
    appendRouteText(result, 'p',
      `Бюджет: ${formatRouteMoney(summary.budget, summary.currency)}. Цены посещения мест не удалось определить.`,
      'route-result-budget');
  }

  const list = document.createElement('ol');
  list.className = 'route-stop-list';
  plan.places.forEach((place, index) => {
    const item = document.createElement('li');
    item.className = 'route-stop';
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.setAttribute('aria-label', `Открыть информацию о месте ${place.name}`);
    appendRouteText(item, 'span', String(index + 1).padStart(2, '0'), 'route-stop-number');
    const details = document.createElement('div');
    details.className = 'route-stop-details';
    appendRouteText(details, 'strong', place.name);
    appendRouteText(details, 'span', place.address || place.topic, 'route-stop-address');
    appendRouteText(details, 'small',
      `${place.topic} · ${place.travelFromPreviousMinutes} мин · ${formatRouteDistance(place.travelFromPreviousMeters)} · ${place.priceLabel}`,
      'route-stop-meta');
    appendRouteText(details, 'small',
      `Время на посещение: ${place.visitDurationMinutes || 45} мин`,
      'route-stop-hours');
    if (place.openNow !== null) {
      appendRouteText(details, 'small',
        place.openNow ? 'Сейчас открыто' : 'Сейчас закрыто',
        'route-stop-hours');
    }
    if (Array.isArray(place.openingHours) && place.openingHours.length) {
      appendRouteText(details, 'small',
        `Часы работы: ${place.openingHours.join('; ')}`,
        'route-stop-hours');
    }
    const link = document.createElement('a');
    link.href = place.googleMapsUri || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name} ${place.address || ''}`)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Открыть на карте';
    details.append(link);
    const visitedButton = document.createElement('button');
    visitedButton.type = 'button';
    visitedButton.className = 'route-visited-button';
    visitedButton.textContent = 'Отметить посещённым';
    visitedButton.addEventListener('click', event => {
      event.stopPropagation();
      const history = getRouteHistory();
      const route = history.find(item => item.id === routeId);
      const visitedPlace = route?.places.find(item => item.name === place.name);
      if (!visitedPlace) return;
      if (visitedPlace.visited) {
        visitedPlace.visited = false;
        visitedPlace.visitedAt = null;
        visitedButton.textContent = 'Отметить посещённым';
      } else {
        visitedPlace.visited = true;
        visitedPlace.visitedAt = new Date().toISOString();
        visitedButton.textContent = 'Посещено ✓';
      }
      if (route) route.status = route.places.some(item => item.visited) ? 'partially_visited' : 'planned';
      saveRouteHistory(history);
    });
    details.append(visitedButton);
    const openPlace = () => {
      window.open(place.googleMapsUri || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name} ${place.address || ''}`)}`, '_blank', 'noopener,noreferrer');
    };
    item.addEventListener('click', event => {
      if (!event.target.closest('a')) openPlace();
    });
    item.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openPlace();
      }
    });
    item.append(details);
    list.append(item);
  });
  result.append(list);
  appendRouteText(result, 'p',
    `После последней остановки до точки старта около ${summary.returnMinutes} мин. Перед поездкой проверьте часы работы и актуальные цены.`,
    'route-return-note');
  const directions = document.createElement('a');
  directions.className = 'route-directions-link';
  directions.href = plan.directionsUrl;
  directions.target = '_blank';
  directions.rel = 'noopener noreferrer';
  directions.textContent = 'Открыть весь маршрут в Google Maps →';
  result.append(directions);
}

function getFunctionErrorMessage(error) {
  const response = error?.context;
  if (response instanceof Response) {
    return response.clone().json()
      .then(body => body?.error || error.message)
      .catch(() => error.message);
  }
  return Promise.resolve(error?.message || 'Не удалось построить маршрут.');
}

routeForm?.addEventListener('submit', async event => {
  event.preventDefault();
  routeError.hidden = true;
  if (!routeForm.reportValidity()) return;
  if (!supabaseClient || !supabaseUser) {
    routeError.textContent = supabaseClient
      ? 'Войдите в аккаунт, чтобы построить маршрут.'
      : 'Сначала настройте подключение Supabase.';
    routeError.hidden = false;
    if (supabaseClient) {
      setAuthMode('signin');
      openAuthDialog();
    }
    return;
  }

  const topics = routeTopicInputs.filter(input => input.checked).map(input => {
    const label = routeTopicLabels[input.value];
    const savedScore = Number(getRouteInterestScores()[label]) || 0;
    return {key:input.value, score:Math.max(1, savedScore)};
  });
  if (!topics.length) {
    routeError.textContent = 'Выберите хотя бы одну интересующую вас тему.';
    routeError.hidden = false;
    return;
  }

  const body = {
    origin:{
      text:routeOriginInput.value.trim(),
      coordinates:routeOriginCoordinates
    },
    durationMinutes:Number(document.getElementById('routeDuration').value),
    placeCount:Number(document.getElementById('routePlaceCount').value),
    budget:Number(document.getElementById('routeBudget').value),
    currency:document.getElementById('routeCurrency').value,
    travelMode:document.getElementById('routeTravelMode').value,
    visitDurationMinutes:[...document.querySelectorAll('#routeDurationList input')]
      .map(input => Number(input.value))
      .filter(Number.isFinite),
    topics
  };
  routeSubmit.disabled = true;
  routeSubmit.textContent = 'Составляем маршрут…';
  try {
    const {data, error} = await supabaseClient.functions.invoke('route-planner', {body});
    if (error) throw new Error(await getFunctionErrorMessage(error));
    if (!data?.plan) throw new Error(data?.error || 'Сервер не вернул маршрут.');
    renderRoutePlan(data.plan);
  } catch (error) {
    console.error('Unable to create the travel route.', error);
    routeError.textContent = error.message || 'Не удалось построить маршрут. Попробуйте ещё раз.';
    routeError.hidden = false;
  } finally {
    routeSubmit.disabled = false;
    routeSubmit.textContent = 'Подобрать маршрут';
  }
});

function loadLocationData(location) {
  loadWeatherForLocation(location);
  loadClimateAnalytics(location);
  updateRoutePlannerOrigin(location);
}

function isoDateAtLocation(timezone) {
  const options = {year:'numeric', month:'2-digit', day:'2-digit'};
  if (timezone && timezone !== 'auto') options.timeZone = timezone;
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(new Date());
  } catch (error) {
    console.warn('Invalid profile timezone; using the browser timezone for climate dates.', error);
    delete options.timeZone;
    parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(new Date());
  }
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addIsoDays(date, amount) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function climateDateLabel(date) {
  return new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'short', timeZone:'UTC'})
    .format(new Date(`${date}T12:00:00Z`))
    .replace('.', '');
}

function createClimateSvgElement(name, attributes) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  Object.entries(attributes).forEach(([attribute, value]) => element.setAttribute(attribute, String(value)));
  return element;
}

function setClimateChartLocation(location) {
  const title = [location?.city || location?.name, location?.country].filter(Boolean).join(', ');
  document.getElementById('analyticsLocation').textContent = title || 'Город не выбран';
}

function renderClimateTemperatureChart(days) {
  const svg = document.getElementById('climateTemperatureChart');
  svg.replaceChildren();
  const width = 900, height = 250, left = 43, right = 16, top = 18, bottom = 34;
  const chartWidth = width - left - right, chartHeight = height - top - bottom;
  const minimum = Math.floor(Math.min(...days.map(day => day.minimum))) - 1;
  const maximum = Math.ceil(Math.max(...days.map(day => day.maximum))) + 1;
  const temperatureRange = Math.max(1, maximum - minimum);
  const x = index => left + index * chartWidth / Math.max(1, days.length - 1);
  const y = value => top + (maximum - value) * chartHeight / temperatureRange;
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = maximum - temperatureRange * tick / 4;
    const lineY = top + chartHeight * tick / 4;
    svg.append(createClimateSvgElement('line', {x1:left, y1:lineY, x2:width - right, y2:lineY, class:'climate-gridline'}));
    const label = createClimateSvgElement('text', {x:left - 8, y:lineY + 3, 'text-anchor':'end', class:'climate-axis-label'});
    label.textContent = Math.round(value);
    svg.append(label);
  }
  const maximumPoints = days.map((day, index) => `${index ? 'L' : 'M'} ${x(index).toFixed(1)} ${y(day.maximum).toFixed(1)}`).join(' ');
  const minimumPoints = days.map((day, index) => `${index ? 'L' : 'M'} ${x(index).toFixed(1)} ${y(day.minimum).toFixed(1)}`).join(' ');
  const areaPath = `${maximumPoints} ${days.slice().reverse().map((day, reverseIndex) => {
    const index = days.length - 1 - reverseIndex;
    return `L ${x(index).toFixed(1)} ${y(day.minimum).toFixed(1)}`;
  }).join(' ')} Z`;
  svg.append(createClimateSvgElement('path', {d:areaPath, class:'climate-temperature-area'}));
  svg.append(createClimateSvgElement('path', {d:maximumPoints, class:'climate-temperature-max'}));
  svg.append(createClimateSvgElement('path', {d:minimumPoints, class:'climate-temperature-min'}));
  days.forEach((day, index) => {
    const maximumPoint = createClimateSvgElement('circle', {cx:x(index), cy:y(day.maximum), r:2.5, class:'climate-temperature-max-point'});
    const maximumTitle = createClimateSvgElement('title', {});
    maximumTitle.textContent = `${climateDateLabel(day.date)} · максимум ${day.maximum.toFixed(1)} °C`;
    maximumPoint.append(maximumTitle);
    svg.append(maximumPoint);
    const minimumPoint = createClimateSvgElement('circle', {cx:x(index), cy:y(day.minimum), r:2.5, class:'climate-temperature-min-point'});
    const minimumTitle = createClimateSvgElement('title', {});
    minimumTitle.textContent = `${climateDateLabel(day.date)} · минимум ${day.minimum.toFixed(1)} °C`;
    minimumPoint.append(minimumTitle);
    svg.append(minimumPoint);
  });
  const labelIndexes = [...new Set([0, Math.round((days.length - 1) / 5), Math.round((days.length - 1) * 2 / 5), Math.round((days.length - 1) * 3 / 5), Math.round((days.length - 1) * 4 / 5), days.length - 1])];
  labelIndexes.forEach(index => {
    const label = createClimateSvgElement('text', {x:x(index), y:height - 7, 'text-anchor':'middle', class:'climate-axis-label'});
    label.textContent = climateDateLabel(days[index].date);
    svg.append(label);
  });
}

function renderClimatePrecipitationChart(days) {
  const svg = document.getElementById('climatePrecipitationChart');
  svg.replaceChildren();
  const width = 900, height = 250, left = 43, right = 16, top = 18, bottom = 34;
  const chartWidth = width - left - right, chartHeight = height - top - bottom;
  const maximum = Math.max(1, Math.ceil(Math.max(...days.map(day => day.precipitation))));
  const x = index => left + index * chartWidth / days.length;
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = maximum * (1 - tick / 4);
    const lineY = top + chartHeight * tick / 4;
    svg.append(createClimateSvgElement('line', {x1:left, y1:lineY, x2:width - right, y2:lineY, class:'climate-gridline'}));
    const label = createClimateSvgElement('text', {x:left - 8, y:lineY + 3, 'text-anchor':'end', class:'climate-axis-label'});
    label.textContent = value.toFixed(value < 1 ? 1 : 0);
    svg.append(label);
  }
  const slot = chartWidth / days.length;
  const barWidth = Math.max(2, slot * .64);
  days.forEach((day, index) => {
    const barHeight = day.precipitation > 0 ? Math.max(2, day.precipitation / maximum * chartHeight) : 0;
    const bar = createClimateSvgElement('rect', {
      x:x(index) + (slot - barWidth) / 2,
      y:top + chartHeight - barHeight,
      width:barWidth,
      height:barHeight,
      rx:Math.min(3, barWidth / 2),
      class:'climate-precipitation-bar'
    });
    const title = createClimateSvgElement('title', {});
    title.textContent = `${climateDateLabel(day.date)} · ${day.precipitation.toFixed(1)} мм`;
    bar.append(title);
    svg.append(bar);
  });
  const labelIndexes = [...new Set([0, Math.round((days.length - 1) / 5), Math.round((days.length - 1) * 2 / 5), Math.round((days.length - 1) * 3 / 5), Math.round((days.length - 1) * 4 / 5), days.length - 1])];
  labelIndexes.forEach(index => {
    const label = createClimateSvgElement('text', {x:x(index) + slot / 2, y:height - 7, 'text-anchor':'middle', class:'climate-axis-label'});
    label.textContent = climateDateLabel(days[index].date);
    svg.append(label);
  });
}

function renderClimateAnalytics(data) {
  const days = data.days;
  const meanTemperature = days.reduce((total, day) => total + day.mean, 0) / days.length;
  const totalPrecipitation = days.reduce((total, day) => total + day.precipitation, 0);
  const wetDays = days.filter(day => day.precipitation > 0).length;
  document.getElementById('climateAverageTemp').textContent = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:1}).format(meanTemperature);
  document.getElementById('climatePrecipTotal').textContent = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:1}).format(totalPrecipitation);
  document.getElementById('climateWetDays').textContent = wetDays;
  document.getElementById('climateDataRange').textContent = `Исторические данные: ${climateDateLabel(data.startDate)} — ${climateDateLabel(data.endDate)} · ${days.length} дней. Open-Meteo обновляет архив с задержкой.`;
  renderClimateTemperatureChart(days);
  renderClimatePrecipitationChart(days);
  document.getElementById('analyticsClimateStatus').textContent = `Данные для ${data.location.city}, ${data.location.country} загружены из Open-Meteo.`;
  document.getElementById('analyticsDataUpdated').textContent = `Open-Meteo · ${days.length} дней`;
}

async function loadClimateAnalytics(location) {
  if (analyticsController) analyticsController.abort();
  const controller = new AbortController();
  analyticsController = controller;
  analyticsClimateData = null;
  analyticsClimateLocation = location ? {
    city:location.city || location.name || '',
    country:location.country || '',
    countryCode:location.countryCode || location.country_code || ''
  } : null;
  setClimateChartLocation(location);
  document.getElementById('climateAverageTemp').textContent = '—';
  document.getElementById('climatePrecipTotal').textContent = '—';
  document.getElementById('climateWetDays').textContent = '—';
  document.getElementById('climateDataRange').textContent = 'Архив Open-Meteo обновляется с задержкой; даты будут указаны после загрузки.';
  document.getElementById('climateTemperatureChart').replaceChildren();
  document.getElementById('climatePrecipitationChart').replaceChildren();
  const city = location?.city || location?.name;
  if (!city) {
    const message = 'Укажите город и страну в профиле, чтобы загрузить климатическую аналитику.';
    document.getElementById('analyticsClimateStatus').textContent = message;
    document.getElementById('analyticsDataUpdated').textContent = 'Open-Meteo · нет локации';
    return;
  }
  document.getElementById('analyticsClimateStatus').textContent = 'Загружаем 30 последних доступных дней…';
  document.getElementById('analyticsDataUpdated').textContent = 'Open-Meteo · загружаем данные';
  try {
    const coordinates = await resolveWeatherCoordinates(location, controller.signal);
    if (controller.signal.aborted) return;
    const endDate = addIsoDays(isoDateAtLocation(location.timezone), -6);
    const startDate = addIsoDays(endDate, -29);
    const params = new URLSearchParams({
      latitude:String(coordinates.latitude),
      longitude:String(coordinates.longitude),
      start_date:startDate,
      end_date:endDate,
      daily:'temperature_2m_max,temperature_2m_min,temperature_2m_mean,precipitation_sum',
      timezone:location.timezone || 'auto'
    });
    const response = await fetch(`https://archive-api.open-meteo.com/v1/archive?${params}`, {signal:controller.signal});
    if (!response.ok) throw new Error(`Open-Meteo archive returned HTTP ${response.status}`);
    const result = await response.json();
    if (controller.signal.aborted) return;
    const daily = result.daily;
    if (!daily?.time?.length || !daily.temperature_2m_max || !daily.temperature_2m_min
      || !daily.temperature_2m_mean || !daily.precipitation_sum) {
      throw new Error('Open-Meteo archive response is missing daily climate variables.');
    }
    const days = daily.time.map((date, index) => ({
      date,
      maximum:daily.temperature_2m_max[index],
      minimum:daily.temperature_2m_min[index],
      mean:daily.temperature_2m_mean[index],
      precipitation:daily.precipitation_sum[index]
    })).filter(day => [day.maximum, day.minimum, day.mean, day.precipitation].every(Number.isFinite));
    if (days.length < 2) throw new Error('Open-Meteo archive returned too few daily records.');
    analyticsClimateData = {location:analyticsClimateLocation, startDate:daily.time[0], endDate:daily.time[daily.time.length - 1], days};
    renderClimateAnalytics(analyticsClimateData);
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error('Unable to load Open-Meteo climate analytics.', error);
    document.getElementById('analyticsClimateStatus').textContent = 'Не удалось загрузить климатические данные Open-Meteo. Проверьте подключение и повторите попытку.';
    document.getElementById('analyticsDataUpdated').textContent = 'Open-Meteo · ошибка загрузки';
    document.getElementById('climateDataRange').textContent = error.message || 'Ошибка при получении климатических данных.';
  }
}

if (!supabaseClient) loadLocationData(demoAccounts[activeDemoAccount]);

document.querySelectorAll('[data-account-action]').forEach(btn => btn.addEventListener('click', () => {
  const messages = {settings:'Настройки аккаунта появятся на следующем этапе.',plan:'Сейчас используется демонстрационный тариф EGOS.',add:'Подключение нескольких аккаунтов добавим позже.'};
  showAccountNotice(messages[btn.dataset.accountAction] || 'Раздел пока недоступен.');
}));
const signOutButton = document.getElementById('signOutButton');
let signOutTimer = null, signOutStart = 0, signOutFrame = null;
function stopSignOutHold() {
  if (!signOutTimer) return;
  clearTimeout(signOutTimer); signOutTimer = null;
  if (signOutFrame) cancelAnimationFrame(signOutFrame);
  signOutButton?.classList.remove('holding');
  const progress = signOutButton?.querySelector('.signout-progress');
  if (progress) progress.style.width = '0%';
}
signOutButton?.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  e.preventDefault(); signOutStart = performance.now();
  signOutButton.classList.add('holding');
  const progress = signOutButton.querySelector('.signout-progress');
  const tick = now => {
    const pct = Math.min(100, ((now - signOutStart) / 1200) * 100);
    if (progress) progress.style.width = pct + '%';
    if (pct < 100 && signOutTimer) signOutFrame = requestAnimationFrame(tick);
  };
  signOutTimer = setTimeout(async () => {
    signOutTimer = null; if (signOutFrame) cancelAnimationFrame(signOutFrame);
    if (progress) progress.style.width = '100%';
    let notice = 'Выход из демо-аккаунта пока не подключён.';
    if (supabaseClient && supabaseUser) {
      try {
        const {error} = await supabaseClient.auth.signOut();
        if (error) throw error;
        notice = 'Вы вышли из аккаунта.';
      } catch (error) {
        console.error('Supabase sign-out failed.', error);
        notice = `Не удалось выйти: ${error.message || 'ошибка Supabase'}`;
      }
    }
    closeAccountMenu(); showAccountNotice(notice);
    setTimeout(() => { if (progress) progress.style.width = '0%'; signOutButton.classList.remove('holding'); }, 500);
  }, 1200);
  signOutFrame = requestAnimationFrame(tick);
});
['pointerup','pointercancel','pointerleave'].forEach(type => signOutButton?.addEventListener(type, stopSignOutHold));
signOutButton?.addEventListener('contextmenu', e => e.preventDefault());

// Theme state is local to this browser; no account or database is involved.
const lamp = document.getElementById('lampSwitch');
const cord = document.getElementById('lampCord');
const bead = document.getElementById('lampBead');
let theme = localStorage.getItem('egos-theme') || 'light';
let pulling = false;
let startY = 0;
let pullY = 0;
function applyTheme(next) {
  theme = next;
  const effective = next === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : next;
  document.body.dataset.theme = effective;
  localStorage.setItem('egos-theme', next);
  lamp.setAttribute('aria-label', effective === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему');
  lamp.title = 'Потяните за шнурок, чтобы сменить тему';
  document.querySelectorAll('.theme-choice').forEach(btn => btn.classList.toggle('active', btn.dataset.accountTheme === next));
}
function toggleTheme() { applyTheme((document.body.dataset.theme || 'light') === 'light' ? 'dark' : 'light'); }
applyTheme(theme);
document.querySelectorAll('.theme-choice').forEach(btn => btn.addEventListener('click', () => applyTheme(btn.dataset.accountTheme)));
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (theme === 'system') applyTheme('system'); });
function setCordPull(distance) {
  const d = Math.max(0, Math.min(24, distance));
  cord.setAttribute('d', `M32 28 Q${32 + d * .16} ${43 + d * .35} ${32 + d * .12} ${60 + d}`);
  bead.setAttribute('cy', String(64 + d));
}
lamp.addEventListener('pointerdown', e => {
  pulling = true; startY = e.clientY; pullY = 0;
  lamp.setPointerCapture(e.pointerId);
});
lamp.addEventListener('pointermove', e => {
  if (!pulling) return;
  pullY = Math.max(0, e.clientY - startY);
  setCordPull(pullY);
});
function releaseLamp() {
  if (!pulling) return;
  pulling = false;
  if (pullY > 9) toggleTheme();
  setCordPull(0);
}
lamp.addEventListener('pointerup', releaseLamp);
lamp.addEventListener('pointercancel', releaseLamp);
lamp.addEventListener('lostpointercapture', releaseLamp);
lamp.addEventListener('click', e => { if (pullY <= 9) toggleTheme(); });

const cropPriceReferences = [
  {name:'Яровая пшеница', price:95000},
  {name:'Ячмень', price:75000},
  {name:'Рапс', price:175000},
  {name:'Подсолнечник', price:180000},
  {name:'Кукуруза', price:85000},
  {name:'Овёс', price:70000},
  {name:'Лён', price:200000},
  {name:'Горох', price:130000},
  {name:'Соя', price:170000}
];
const cropPriceByName = new Map(cropPriceReferences.map(crop => [crop.name, crop.price]));
const initialDemoFields = [
  {id:'demo-field-north', name:'Северное поле', areaHa:48.2, crop:'Яровая пшеница', equipmentCount:null, fuelPerHa:null, yieldTPerHa:null, pricePerTonKzt:cropPriceByName.get('Яровая пшеница'), createdAt:'2025-04-15T08:00:00+05:00'},
  {id:'demo-field-east', name:'Восточное поле', areaHa:36.8, crop:'Ячмень', equipmentCount:null, fuelPerHa:null, yieldTPerHa:null, pricePerTonKzt:cropPriceByName.get('Ячмень'), createdAt:'2025-04-20T08:00:00+05:00'},
  {id:'demo-field-south', name:'Южное поле', areaHa:52.4, crop:'Рапс', equipmentCount:null, fuelPerHa:null, yieldTPerHa:null, pricePerTonKzt:cropPriceByName.get('Рапс'), createdAt:'2025-04-25T08:00:00+05:00'},
  {id:'demo-field-west', name:'Западное поле', areaHa:41.6, crop:'Яровая пшеница', equipmentCount:null, fuelPerHa:null, yieldTPerHa:null, pricePerTonKzt:cropPriceByName.get('Яровая пшеница'), createdAt:'2025-05-01T08:00:00+05:00'}
];
let fieldRecords = [];
let fieldCards = [];
let fieldFilter = 'all';
let fieldLoadToken = 0;
let fieldDataState = 'loading';
const fieldSearch = document.getElementById('fieldSearch');
const fieldDataStatus = document.getElementById('fieldDataStatus');
const fieldForm = document.getElementById('fieldForm');
const fieldDialog = document.getElementById('fieldDialog');
const fieldFormError = document.getElementById('fieldFormError');
const fieldNameInput = document.getElementById('fieldName');
const fieldAreaInput = document.getElementById('fieldArea');
const fieldCropInput = document.getElementById('fieldCrop');
const fieldSowingDateInput = document.getElementById('fieldSowingDate');
const fieldHarvestStartInput = document.getElementById('fieldHarvestStart');
const fieldHarvestEndInput = document.getElementById('fieldHarvestEnd');
const fieldLocationInput = document.getElementById('fieldLocation');
const fieldWeatherLocationInput = document.getElementById('fieldWeatherLocation');
const fieldWeatherSuggestions = document.getElementById('fieldWeatherSuggestions');
const fieldWeatherLocationStatus = document.getElementById('fieldWeatherLocationStatus');
const fieldEquipmentInput = document.getElementById('fieldEquipment');
const fieldFuelInput = document.getElementById('fieldFuel');
const fieldYieldInput = document.getElementById('fieldYield');
const fieldPriceInput = document.getElementById('fieldPrice');
const fieldSuppliesCostInput = document.getElementById('fieldSuppliesCost');
const fieldPriceNote = document.getElementById('fieldPriceNote');
const fieldSeasonPreview = document.getElementById('fieldSeasonPreview');
let selectedFieldWeatherLocation = null;
let fieldWeatherSearchTimer = 0;
let fieldWeatherSearchController = null;
const cropSeasonCalendar = {
  'Яровая пшеница':{sowing:[4,5],harvest:[8,9]},
  'Ячмень':{sowing:[4,5],harvest:[7,8]},
  'Рапс':{sowing:[4,5],harvest:[8,9]},
  'Подсолнечник':{sowing:[5,5],harvest:[9,10]},
  'Кукуруза':{sowing:[5,5],harvest:[9,10]},
  'Овёс':{sowing:[4,5],harvest:[8,9]},
  'Лён':{sowing:[4,5],harvest:[8,9]},
  'Горох':{sowing:[4,5],harvest:[7,8]},
  'Соя':{sowing:[5,5],harvest:[9,10]}
};
const russianMonths = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];

function currentFieldSeasonYear(date = new Date()) {
  return new Intl.DateTimeFormat('en', {year:'numeric', timeZone:'Asia/Almaty'}).format(date);
}

function fieldSeasonYear(createdAt) {
  const date = new Date(createdAt);
  if (!Number.isFinite(date.getTime())) throw new Error('У поля указана некорректная дата создания.');
  return currentFieldSeasonYear(date);
}

function formatFieldNumber(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('ru-RU', {maximumFractionDigits:digits});
}

function formatKzt(value) {
  return `${Number(value).toLocaleString('ru-RU', {maximumFractionDigits:0})} ₸`;
}

function formatMonthWindow(window) {
  const months = window.map(month => ['','январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'][month]);
  return months[0] === months[1] ? months[0] : `${months[0]}–${months[1]}`;
}

function formatMonthValue(value) {
  if (!value) return '';
  const [year, month] = value.split('-').map(Number);
  return `${['','январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'][month]} ${year}`;
}

function formatSowingDate(value) {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  return `${day} ${russianMonths[month - 1]} ${year}`;
}

function fieldCalendarSummary(field) {
  const reference = cropSeasonCalendar[field.crop] || {sowing:[4,5],harvest:[8,9]};
  const sowing = field.sowingDate
    ? formatSowingDate(field.sowingDate)
    : `${formatMonthWindow(reference.sowing)} · ориентировочно`;
  const harvest = field.harvestStart && field.harvestEnd
    ? `${formatMonthValue(field.harvestStart)} — ${formatMonthValue(field.harvestEnd)}`
    : `${formatMonthWindow(reference.harvest)} · ориентировочно`;
  return {sowing, harvest};
}

function fieldCountLabel(count) {
  const remainder = count % 10;
  const lastTwo = count % 100;
  const noun = lastTwo >= 11 && lastTwo <= 14 ? 'полей' : remainder === 1 ? 'поле' : remainder >= 2 && remainder <= 4 ? 'поля' : 'полей';
  return `${count} ${noun}`;
}

function setFieldDataStatus(message, isError = false) {
  fieldDataStatus.textContent = message;
  fieldDataStatus.classList.toggle('is-error', isError);
}

function nullableFieldNumber(value) {
  return value === '' || value === null || value === undefined ? null : Number(value);
}

function validDateValue(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validMonthValue(value) {
  if (!value) return true;
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function normalizeLocalField(field) {
  if (!field || typeof field.id !== 'string' || typeof field.name !== 'string' || !field.name.trim()) {
    throw new Error('В сохранённых данных найдено поле без ID или названия.');
  }
  const normalized = {
    id:field.id,
    name:field.name,
    areaHa:Number(field.areaHa),
    crop:String(field.crop || ''),
    sowingDate:String(field.sowingDate || ''),
    harvestStart:String(field.harvestStart || ''),
    harvestEnd:String(field.harvestEnd || ''),
    location:String(field.location || ''),
    weatherLocation:String(field.weatherLocation || ''),
    latitude:nullableFieldNumber(field.latitude),
    longitude:nullableFieldNumber(field.longitude),
    timezone:field.timezone || '',
    equipmentCount:nullableFieldNumber(field.equipmentCount),
    fuelPerHa:nullableFieldNumber(field.fuelPerHa),
    yieldTPerHa:nullableFieldNumber(field.yieldTPerHa),
    suppliesCostPerHa:nullableFieldNumber(field.suppliesCostPerHa),
    pricePerTonKzt:Number(field.pricePerTonKzt),
    createdAt:field.createdAt
  };
  const optionalValues = [normalized.equipmentCount, normalized.fuelPerHa, normalized.yieldTPerHa, normalized.suppliesCostPerHa];
  if (!Number.isFinite(normalized.areaHa) || normalized.areaHa <= 0 || !normalized.crop
    || !Number.isFinite(normalized.pricePerTonKzt) || normalized.pricePerTonKzt < 0
    || optionalValues.some(value => value !== null && (!Number.isFinite(value) || value < 0))
    || (normalized.latitude === null) !== (normalized.longitude === null)
    || (normalized.latitude !== null && (!Number.isFinite(normalized.latitude) || normalized.latitude < -90 || normalized.latitude > 90))
    || (normalized.longitude !== null && (!Number.isFinite(normalized.longitude) || normalized.longitude < -180 || normalized.longitude > 180))) {
    throw new Error(`У поля «${field.name}» некорректно указана площадь, культура или цена.`);
  }
  if (!validDateValue(normalized.sowingDate) || !validMonthValue(normalized.harvestStart)
    || !validMonthValue(normalized.harvestEnd)
    || (normalized.harvestStart && normalized.harvestEnd && normalized.harvestStart > normalized.harvestEnd)) {
    throw new Error(`У поля «${field.name}» некорректно указаны даты посева или уборки.`);
  }
  fieldSeasonYear(normalized.createdAt);
  return normalized;
}

function mapSupabaseField(row) {
  return normalizeLocalField({
    id:String(row.id),
    name:row.name,
    areaHa:Number(row.area_ha),
    crop:row.crop,
    sowingDate:row.sowing_date || '',
    harvestStart:row.harvest_start ? String(row.harvest_start).slice(0, 7) : '',
    harvestEnd:row.harvest_end ? String(row.harvest_end).slice(0, 7) : '',
    location:row.location_label || '',
    weatherLocation:row.weather_location || '',
    latitude:row.latitude,
    longitude:row.longitude,
    timezone:row.timezone || '',
    equipmentCount:row.equipment_count,
    fuelPerHa:row.fuel_l_per_ha,
    yieldTPerHa:row.avg_yield_t_per_ha,
    suppliesCostPerHa:row.supplies_cost_per_ha,
    pricePerTonKzt:Number(row.price_per_t_kzt),
    createdAt:row.created_at
  });
}

function isMissingFieldSchemaColumn(error) {
  const message = String(error?.message || '');
  return error?.code === '42703'
    && ['location_label', 'weather_location', 'latitude', 'longitude', 'timezone', 'sowing_date', 'harvest_start', 'harvest_end', 'supplies_cost_per_ha'].some(column => message.includes(column));
}

function saveDemoFields(fields) {
  localStorage.setItem(`egos-fields-${activeDemoAccount}`, JSON.stringify(fields));
}

async function loadFieldData() {
  const requestToken = ++fieldLoadToken;
  fieldDataState = 'loading';
  fieldRecords = [];
  renderFieldCards();
  renderTodayFieldActivities();
  if (supabaseClient && !supabaseUser) {
    fieldRecords = [];
    setFieldDataStatus('Проверяем аккаунт…');
    renderFieldCards();
    return;
  }
  if (supabaseClient && supabaseUser) {
    setFieldDataStatus('Загружаем поля из Supabase…');
    try {
      const queryFields = columns => supabaseClient
        .from('farm_fields')
        .select(columns)
        .eq('owner_id', supabaseUser.id)
        .order('created_at', {ascending:false});
      const fieldSelections = [
        {columns:'id, name, area_ha, crop, location_label, weather_location, latitude, longitude, timezone, sowing_date, harvest_start, harvest_end, equipment_count, fuel_l_per_ha, avg_yield_t_per_ha, supplies_cost_per_ha, price_per_t_kzt, created_at', hasLocationColumns:true, hasSuppliesCostColumn:true},
        {columns:'id, name, area_ha, crop, location_label, weather_location, latitude, longitude, timezone, sowing_date, harvest_start, harvest_end, equipment_count, fuel_l_per_ha, avg_yield_t_per_ha, price_per_t_kzt, created_at', hasLocationColumns:true, hasSuppliesCostColumn:false},
        {columns:'id, name, area_ha, crop, equipment_count, fuel_l_per_ha, avg_yield_t_per_ha, supplies_cost_per_ha, price_per_t_kzt, created_at', hasLocationColumns:false, hasSuppliesCostColumn:true},
        {columns:'id, name, area_ha, crop, equipment_count, fuel_l_per_ha, avg_yield_t_per_ha, price_per_t_kzt, created_at', hasLocationColumns:false, hasSuppliesCostColumn:false}
      ];
      let data;
      let error;
      let fieldSchema = fieldSelections[0];
      for (const selection of fieldSelections) {
        const result = await queryFields(selection.columns);
        data = result.data;
        error = result.error;
        if (!error) {
          fieldSchema = selection;
          break;
        }
        if (!isMissingFieldSchemaColumn(error)) throw error;
      }
      if (error) throw error;
      if (requestToken !== fieldLoadToken) return;
      fieldRecords = (data || []).map(mapSupabaseField);
      fieldDataState = 'loaded';
      setFieldDataStatus(!fieldSchema.hasSuppliesCostColumn
        ? 'Поля загружены. Чтобы сохранять расходы на расходники, выполните обновлённый supabase/schema.sql.'
        : !fieldSchema.hasLocationColumns
          ? 'Поля загружены. Чтобы сохранять местоположение и календарь, выполните обновлённый supabase/schema.sql.'
          : 'Поля аккаунта сохраняются в Supabase.');
      if (fieldSchema.hasLocationColumns && fieldSchema.hasSuppliesCostColumn) {
        renderFieldCards();
        renderTodayFieldActivities();
        return;
      }
      if (!fieldSchema.hasLocationColumns) {
        setFieldDataStatus('Поля загружены. Чтобы сохранять местоположение и календарь, выполните обновлённый supabase/schema.sql.');
      }
      renderFieldCards();
      renderTodayFieldActivities();
    } catch (error) {
      if (requestToken !== fieldLoadToken) return;
      console.error('Unable to load farm fields from Supabase.', error);
      fieldRecords = [];
      fieldDataState = 'error';
      setFieldDataStatus('Не удалось загрузить поля. Выполните актуальный supabase/schema.sql и проверьте доступ к farm_fields.', true);
      renderFieldCards();
      renderTodayFieldActivities();
    }
    return;
  }
  const storageKey = `egos-fields-${activeDemoAccount}`;
  try {
    const saved = localStorage.getItem(storageKey);
    if (requestToken !== fieldLoadToken) return;
    if (saved === null) {
      fieldRecords = initialDemoFields.map(field => ({...field}));
      saveDemoFields(fieldRecords);
    } else {
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) throw new Error('Локальные данные полей должны быть списком.');
      fieldRecords = parsed.map(normalizeLocalField);
    }
    fieldDataState = 'loaded';
    setFieldDataStatus('Демо-режим · поля сохраняются в этом браузере.');
    renderFieldCards();
    renderTodayFieldActivities();
  } catch (error) {
    if (requestToken !== fieldLoadToken) return;
    console.error('Unable to load demo fields from local storage.', error);
    fieldRecords = [];
    fieldDataState = 'error';
    setFieldDataStatus('Не удалось загрузить демо-поля из хранилища браузера.', true);
    renderFieldCards();
    renderTodayFieldActivities();
  }
}

function updateFieldPriceFromCrop() {
  const cropPrice = cropPriceByName.get(fieldCropInput.value);
  if (cropPrice === undefined) {
    fieldPriceNote.textContent = 'Для этой культуры нет цены в демо-справочнике.';
    return;
  }
  fieldPriceInput.value = String(cropPrice);
  fieldPriceNote.textContent = `Ориентир для ${fieldCropInput.value} · демо-цена, не рыночная котировка.`;
  updateFieldRevenuePreview();
}

function updateFieldRevenuePreview() {
  const area = Number(fieldAreaInput.value);
  const yieldPerHa = Number(fieldYieldInput.value);
  const price = Number(fieldPriceInput.value);
  const suppliesCostPerHa = nullableFieldNumber(fieldSuppliesCostInput.value);
  const preview = document.getElementById('fieldRevenuePreview');
  if (!preview) return;
  if (!fieldAreaInput.value || !fieldYieldInput.value || !fieldPriceInput.value || !Number.isFinite(area * yieldPerHa * price)) {
    preview.textContent = 'Заполните площадь и урожайность, чтобы увидеть ориентировочную выручку.';
    return;
  }
  const revenue = area * yieldPerHa * price;
  preview.textContent = suppliesCostPerHa === null
    ? `Ориентировочная выручка: ${formatKzt(revenue)}. Укажите расходники, чтобы рассчитать чистую прибыль.`
    : `Выручка: ${formatKzt(revenue)} · расходники: ${formatKzt(area * suppliesCostPerHa)} · чистая прибыль: ${formatKzt(revenue - area * suppliesCostPerHa)}.`;
}

function updateFieldCalendarPreview(field = null) {
  const calendar = fieldCalendarSummary(field || {
    crop:fieldCropInput.value,
    sowingDate:fieldSowingDateInput.value,
    harvestStart:fieldHarvestStartInput.value,
    harvestEnd:fieldHarvestEndInput.value
  });
  const created = field
    ? `Добавлено ${new Date(field.createdAt).toLocaleDateString('ru-RU', {timeZone:'Asia/Almaty'})} · сезон ${fieldSeasonYear(field.createdAt)}. `
    : `Сезон будет определён по дате добавления: ${currentFieldSeasonYear()}. `;
  fieldSeasonPreview.textContent = `${created}Посев: ${calendar.sowing}. План уборки: ${calendar.harvest}. Календарь приблизительный; уточните сроки для своего региона.`;
}

function openFieldDialog(fieldId = '') {
  if (supabaseClient && !supabaseUser) {
    setAuthMode('signin');
    openAuthDialog();
    return;
  }
  const field = fieldRecords.find(item => item.id === fieldId);
  fieldForm.reset();
  document.getElementById('fieldId').value = field?.id || '';
  document.getElementById('fieldDialogTitle').textContent = field ? 'Редактировать поле' : 'Новое поле';
  document.getElementById('fieldSaveButton').textContent = field ? 'Сохранить изменения' : 'Сохранить поле';
  fieldNameInput.value = field?.name || '';
  fieldAreaInput.value = field ? String(field.areaHa) : '';
  fieldCropInput.value = field?.crop || cropPriceReferences[0].name;
  fieldSowingDateInput.value = field?.sowingDate || '';
  fieldHarvestStartInput.value = field?.harvestStart || '';
  fieldHarvestEndInput.value = field?.harvestEnd || '';
  fieldLocationInput.value = field?.location || '';
  fieldWeatherLocationInput.value = field?.weatherLocation || '';
  selectedFieldWeatherLocation = field?.latitude !== null && field?.latitude !== undefined
    && field?.longitude !== null && field?.longitude !== undefined
    ? {name:field.weatherLocation, latitude:field.latitude, longitude:field.longitude, timezone:field.timezone || 'auto'}
    : null;
  fieldWeatherSuggestions.replaceChildren();
  fieldWeatherSuggestions.hidden = true;
  fieldWeatherLocationInput.setAttribute('aria-expanded', 'false');
  fieldWeatherLocationStatus.textContent = selectedFieldWeatherLocation
    ? 'Сохранённые координаты поля выбраны.'
    : 'Выберите подсказку, чтобы сохранить координаты для прогноза.';
  fieldEquipmentInput.value = field?.equipmentCount ?? '';
  fieldFuelInput.value = field?.fuelPerHa ?? '';
  fieldYieldInput.value = field?.yieldTPerHa ?? '';
  fieldPriceInput.value = String(field?.pricePerTonKzt ?? cropPriceByName.get(fieldCropInput.value));
  fieldSuppliesCostInput.value = field?.suppliesCostPerHa ?? '';
  fieldPriceNote.textContent = `Ориентир для ${fieldCropInput.value} · демо-цена, не рыночная котировка.`;
  updateFieldCalendarPreview(field);
  fieldFormError.hidden = true;
  updateFieldRevenuePreview();
  closeAccountMenu();
  fieldDialog.showModal();
}

fieldCropInput.replaceChildren(...cropPriceReferences.map(crop => new Option(crop.name, crop.name)));
fieldCropInput.addEventListener('change', () => {
  updateFieldPriceFromCrop();
  updateFieldCalendarPreview();
});
[fieldSowingDateInput, fieldHarvestStartInput, fieldHarvestEndInput].forEach(input => input.addEventListener('input', () => updateFieldCalendarPreview()));
async function searchFieldWeatherLocations(query) {
  const params = new URLSearchParams({name:query, count:'20', language:'ru', format:'json', countryCode:'KZ'});
  const controller = new AbortController();
  fieldWeatherSearchController = controller;
  fieldWeatherLocationStatus.textContent = 'Ищем населённые пункты…';
  try {
    const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`, {signal:controller.signal});
    if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`);
    const data = await response.json();
    if (controller.signal.aborted || query !== fieldWeatherLocationInput.value.trim()) return;
    const results = (data.results || []).filter(result => result.country_code === 'KZ');
    if (!results.length) {
      fieldWeatherLocationStatus.textContent = 'Населённые пункты Казахстана не найдены.';
      return;
    }
    fieldWeatherSuggestions.replaceChildren();
    results.forEach(result => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'city-suggestion';
      option.setAttribute('role', 'option');
      option.textContent = [result.name, result.admin1].filter(Boolean).join(' · ');
      option.addEventListener('click', () => {
        selectedFieldWeatherLocation = {
          name:result.name,
          latitude:result.latitude,
          longitude:result.longitude,
          timezone:result.timezone || 'auto'
        };
        fieldWeatherLocationInput.value = result.name;
        fieldWeatherSuggestions.replaceChildren();
        fieldWeatherSuggestions.hidden = true;
        fieldWeatherLocationInput.setAttribute('aria-expanded', 'false');
        fieldWeatherLocationStatus.textContent = `Координаты выбраны: ${result.latitude.toFixed(4)}, ${result.longitude.toFixed(4)}.`;
      });
      fieldWeatherSuggestions.append(option);
    });
    fieldWeatherSuggestions.hidden = false;
    fieldWeatherLocationInput.setAttribute('aria-expanded', 'true');
    fieldWeatherLocationStatus.textContent = 'Выберите ближайший населённый пункт. Точный ориентир сохранится отдельно.';
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error('Open-Meteo field location search failed.', error);
    fieldWeatherLocationStatus.textContent = 'Не удалось найти населённый пункт. Проверьте подключение и попробуйте ещё раз.';
  }
}
fieldWeatherLocationInput?.addEventListener('input', () => {
  selectedFieldWeatherLocation = null;
  if (fieldWeatherSearchTimer) window.clearTimeout(fieldWeatherSearchTimer);
  if (fieldWeatherSearchController) fieldWeatherSearchController.abort();
  fieldWeatherSuggestions.replaceChildren();
  fieldWeatherSuggestions.hidden = true;
  fieldWeatherLocationInput.setAttribute('aria-expanded', 'false');
  const query = fieldWeatherLocationInput.value.trim();
  if (query.length < 2) {
    fieldWeatherLocationStatus.textContent = 'Введите не менее двух символов.';
    return;
  }
  fieldWeatherLocationStatus.textContent = 'Подготовка поиска…';
  fieldWeatherSearchTimer = window.setTimeout(() => searchFieldWeatherLocations(query), 300);
});
fieldWeatherLocationInput?.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    fieldWeatherSuggestions.hidden = true;
    fieldWeatherLocationInput.setAttribute('aria-expanded', 'false');
  }
});

document.getElementById('fieldUseLocation')?.addEventListener('click', () => {
  const locateButton = document.getElementById('fieldUseLocation');
  if (!geolocationIsAvailable()) {
    fieldWeatherLocationStatus.textContent = window.isSecureContext
      ? 'Браузер не поддерживает определение местоположения.'
      : 'GPS доступен только через HTTPS или localhost. Откройте сайт через https:// или Live Server на localhost.';
    return;
  }
  locateButton.disabled = true;
  fieldWeatherLocationStatus.textContent = 'Запрашиваем разрешение на доступ к GPS…';
  requestCurrentPosition({highAccuracy:true, timeout:15_000}).then(async position => {
    const latitude = position.coords.latitude;
    const longitude = position.coords.longitude;
    fieldWeatherLocationStatus.textContent = 'GPS определён. Получаем название улицы и города…';
    try {
      const located = await reverseGeocodeCoordinates(latitude, longitude);
      const city = located.city;
      const addressLabel = located.addressLabel;

      selectedFieldWeatherLocation = {
        name:city,
        latitude,
        longitude,
        timezone:'auto'
      };
      fieldWeatherLocationInput.value = city;
      fieldLocationInput.value = addressLabel;
      fieldWeatherSuggestions.replaceChildren();
      fieldWeatherSuggestions.hidden = true;
      fieldWeatherLocationInput.setAttribute('aria-expanded', 'false');
      fieldWeatherLocationStatus.textContent = `Определено: ${addressLabel}.`;
    } catch (error) {
      console.error('Unable to reverse-geocode the field location.', error);
      const coordinatesLabel = `Координаты: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
      selectedFieldWeatherLocation = {
        name:'Текущее местоположение',
        latitude,
        longitude,
        timezone:'auto'
      };
      fieldWeatherLocationInput.value = 'Текущее местоположение';
      fieldLocationInput.value = coordinatesLabel;
      fieldWeatherLocationStatus.textContent = `${coordinatesLabel}. Название адреса временно определить не удалось.`;
    } finally {
      locateButton.disabled = false;
    }
  }).catch(error => {
    fieldWeatherLocationStatus.textContent = geolocationErrorMessage(error);
    locateButton.disabled = false;
  });
});
[fieldAreaInput, fieldYieldInput, fieldPriceInput, fieldSuppliesCostInput].forEach(input => input.addEventListener('input', updateFieldRevenuePreview));
fieldForm?.addEventListener('input', () => { fieldFormError.hidden = true; });
document.getElementById('fieldAddButton')?.addEventListener('click', () => openFieldDialog());
document.getElementById('fieldClose')?.addEventListener('click', () => fieldDialog.close());
document.getElementById('fieldCancel')?.addEventListener('click', () => fieldDialog.close());
fieldDialog?.addEventListener('click', event => { if (event.target === fieldDialog) fieldDialog.close(); });

// Swipeable metric tabs: buttons, touch swipes and keyboard arrows share state.
const statTabs = [...document.querySelectorAll('.stats-tab')];
const statPanels = [...document.querySelectorAll('.stat-panel')];
const statDots = [...document.querySelectorAll('.stats-dot')];
const statsStage = document.getElementById('statsStage');
let activeStat = 0;
function selectStat(index) {
  activeStat = Math.max(0, Math.min(statTabs.length - 1, index));
  statTabs.forEach((tab, i) => {
    const active = i === activeStat;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  statPanels.forEach((panel, i) => panel.classList.toggle('active', i === activeStat));
  statDots.forEach((dot, i) => dot.classList.toggle('active', i === activeStat));
  statTabs[activeStat]?.scrollIntoView({block:'nearest', inline:'nearest', behavior:'smooth'});
}
statTabs.forEach((tab, i) => tab.addEventListener('click', () => selectStat(i)));
statTabs.forEach((tab, i) => tab.addEventListener('keydown', e => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + statTabs.length) % statTabs.length;
    selectStat(next); statTabs[next].focus();
  }
}));
if (statsStage) {
  let startX = 0, startY = 0;
  statsStage.addEventListener('pointerdown', e => { startX = e.clientX; startY = e.clientY; });
  statsStage.addEventListener('pointerup', e => {
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) selectStat(activeStat + (dx < 0 ? 1 : -1));
  });
}

// Field records are stored per demo account, or in Supabase for signed-in users.
const fieldRail = document.getElementById('fieldRail');
const fieldCount = document.getElementById('fieldRailCount');
const fieldRailControls = document.getElementById('fieldRailControls');
const fieldResultsCount = document.getElementById('fieldResultsCount');
const fieldEmpty = document.getElementById('fieldEmpty');
const fieldCurrentSeason = document.getElementById('fieldCurrentSeason');
const overviewFieldActivity = document.getElementById('overviewFieldActivity');
let activityRenderToken = 0;

function createFieldDetail(label, value) {
  const detail = document.createElement('div');
  const caption = document.createElement('span');
  const strong = document.createElement('strong');
  caption.textContent = label;
  strong.textContent = value;
  detail.append(caption, strong);
  return detail;
}

function renderTodayFieldActivities() {
  const token = ++activityRenderToken;
  if (!overviewFieldActivity) return;
  overviewFieldActivity.replaceChildren();
  if (fieldDataState !== 'loaded') {
    const item = document.createElement('div');
    item.className = 'activity-item';
    const text = document.createElement('strong');
    text.textContent = fieldDataState === 'error' ? 'Не удалось загрузить список полей' : 'Загружаем план на сегодня…';
    item.append(text);
    overviewFieldActivity.append(item);
    return;
  }
  if (!fieldRecords.length) {
    const item = document.createElement('div');
    item.className = 'activity-item';
    item.textContent = 'Добавьте поле, чтобы получить план работ.';
    overviewFieldActivity.append(item);
    return;
  }
  const loading = document.createElement('div');
  loading.className = 'activity-item';
  loading.textContent = 'Составляем погодные рекомендации по полям…';
  overviewFieldActivity.append(loading);
  Promise.all(fieldRecords.map(async field => {
    try {
      const {data} = await fetchFieldForecast(field);
      const daily = data.daily;
      const day = daily.time[0];
      const hourlyIndices = data.hourly.time.map((time, index) => time.startsWith(day) ? index : -1).filter(index => index >= 0);
      const humidityValues = hourlyIndices
        .map(index => Number(data.hourly.relative_humidity_2m?.[index]))
        .filter(Number.isFinite);
      const humidity = humidityValues.length ? humidityValues.reduce((sum, value) => sum + value, 0) / humidityValues.length : null;
      const guidance = fieldWeatherTasks({
        wind:Number(daily.wind_speed_10m_max?.[0]),
        precipitationChance:Number(daily.precipitation_probability_max?.[0]),
        rainMm:Number(daily.precipitation_sum?.[0]),
        maxTemp:Number(daily.temperature_2m_max?.[0]),
        humidity
      }).join('. ');
      return {
        field,
        day,
        guidance,
        workHour:fieldWorkHour(data, hourlyIndices),
      };
    } catch (error) {
      console.error(`Unable to load today's activity for "${field.name}".`, error);
      return {field, error:error.message || 'Неизвестная ошибка'};
    }
  })).then(activities => {
    if (token !== activityRenderToken) return;
    overviewFieldActivity.replaceChildren();
    activities.forEach(activity => {
      const item = document.createElement('div');
      item.className = 'activity-item today-field-activity';
      const icon = document.createElement('span');
      icon.className = 'activity-icon icon-leaf';
      icon.textContent = activity.error ? '!' : '✳';
      const content = document.createElement('div');
      const title = document.createElement('strong');
      const description = document.createElement('small');
      const time = document.createElement('time');
      title.textContent = `${activity.field.name} · сегодня`;
      if (activity.error) {
        description.textContent = `Не удалось получить погодный план: ${activity.error}`;
        time.textContent = 'Проверьте';
      } else {
        description.textContent = `${activity.guidance}${activity.workHour ? ` Окно для работ около ${activity.workHour}.` : ''}`;
        time.textContent = new Intl.DateTimeFormat('ru-RU', {weekday:'short', day:'numeric', month:'short'})
          .format(new Date(`${activity.day}T12:00:00`));
      }
      content.append(title, description);
      item.append(icon, content, time);
      overviewFieldActivity.append(item);
    });
  });
}

function createFieldCard(field, index) {
  const card = document.createElement('article');
  card.className = 'field-card rail-field';
  const visual = document.createElement('div');
  visual.className = `field-visual field-${['one','two','three','four'][index % 4]}`;
  const season = fieldSeasonYear(field.createdAt);
  const status = document.createElement('span');
  status.className = 'field-status';
  status.textContent = `● Сезон ${season}`;
  const number = document.createElement('span');
  number.className = 'field-number';
  number.textContent = String(index + 1).padStart(2, '0');
  visual.append(status, number);

  const info = document.createElement('div');
  info.className = 'field-info';
  const titleGroup = document.createElement('div');
  const title = document.createElement('h3');
  const summary = document.createElement('p');
  title.textContent = field.name;
  summary.textContent = `${field.crop} · сезон ${season}`;
  titleGroup.append(title, summary);
  const area = document.createElement('strong');
  area.append(document.createTextNode(formatFieldNumber(field.areaHa)), Object.assign(document.createElement('small'), {textContent:' га'}));
  info.append(titleGroup, area);

  const price = Number.isFinite(Number(field.pricePerTonKzt)) ? Number(field.pricePerTonKzt) : cropPriceByName.get(field.crop);
  const details = document.createElement('div');
  details.className = 'field-detail-grid';
  details.append(
    createFieldDetail('Техника', field.equipmentCount === null ? '—' : `${formatFieldNumber(field.equipmentCount, 0)} шт.`),
    createFieldDetail('Топливо', field.fuelPerHa === null ? '—' : `${formatFieldNumber(field.fuelPerHa, 1)} л/га`),
    createFieldDetail('Урожайность', field.yieldTPerHa === null ? '—' : `${formatFieldNumber(field.yieldTPerHa)} т/га`),
    createFieldDetail('Расходники', field.suppliesCostPerHa === null ? '—' : `${formatKzt(field.suppliesCostPerHa)}/га`),
    createFieldDetail('Цена · ₸/т', price === undefined ? '—' : formatKzt(price)),
    createFieldDetail('Местоположение', field.location || 'Не указано')
  );
  const revenue = document.createElement('div');
  revenue.className = 'field-revenue';
  const revenueLabel = document.createElement('span');
  const revenueValue = document.createElement('strong');
  revenueLabel.textContent = 'Прогноз выручки';
  revenueValue.textContent = field.yieldTPerHa === null
    ? 'Укажите урожайность'
    : Number.isFinite(price) ? formatKzt(field.areaHa * field.yieldTPerHa * price) : 'Нет цены';
  revenue.append(revenueLabel, revenueValue);

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'field-edit-button';
  edit.textContent = 'Редактировать';
  edit.addEventListener('click', () => openFieldDialog(field.id));
  const planButton = document.createElement('button');
  planButton.type = 'button';
  planButton.className = 'field-plan-button';
  planButton.textContent = 'Подробности о поле';
  const planPanel = document.createElement('div');
  planPanel.className = 'field-weather-plan';
  planPanel.hidden = true;
  planButton.addEventListener('click', async () => {
    planPanel.hidden = !planPanel.hidden;
    if (!planPanel.hidden) await loadFieldWeatherPlan(field, planPanel);
  });
  card.append(visual, info, details, revenue, planButton, planPanel, edit);
  return card;
}

function getFieldSummary() {
  const fieldsWithYield = fieldRecords.filter(field => field.yieldTPerHa !== null && Number.isFinite(field.yieldTPerHa));
  const areaWithYield = fieldsWithYield.reduce((total, field) => total + field.areaHa, 0);
  const expectedHarvest = fieldsWithYield.reduce((total, field) => total + field.areaHa * field.yieldTPerHa, 0);
  return {
    totalArea:fieldRecords.reduce((total, field) => total + field.areaHa, 0),
    fieldCount:fieldRecords.length,
    fieldsWithYield:fieldsWithYield.length,
    areaWithYield,
    expectedHarvest,
    averageYield:areaWithYield > 0 ? expectedHarvest / areaWithYield : null
  };
}

function getFinancialSummary() {
  const fieldsWithSuppliesCost = fieldRecords.filter(field => field.suppliesCostPerHa !== null);
  const fieldsWithProfit = fieldRecords.filter(field => field.yieldTPerHa !== null && field.suppliesCostPerHa !== null);
  const supplyExpenses = fieldsWithSuppliesCost.reduce((total, field) => total + field.areaHa * field.suppliesCostPerHa, 0);
  const netProfit = fieldsWithProfit.reduce((total, field) => {
    const revenue = field.areaHa * field.yieldTPerHa * field.pricePerTonKzt;
    return total + revenue - field.areaHa * field.suppliesCostPerHa;
  }, 0);
  return {fieldsWithSuppliesCost, fieldsWithProfit, supplyExpenses, netProfit};
}

function renderFinancialAnalytics() {
  const expenseTotal = document.getElementById('analyticsSupplyExpenses');
  const profitTotal = document.getElementById('analyticsNetProfit');
  const chart = document.getElementById('financeChart');
  const note = document.getElementById('financeNote');
  if (!expenseTotal || !profitTotal || !chart || !note) return;
  chart.replaceChildren();
  if (fieldDataState !== 'loaded') {
    expenseTotal.textContent = '—';
    profitTotal.textContent = '—';
    note.textContent = fieldDataState === 'error' ? 'Финансовые данные полей недоступны.' : 'Загружаем данные полей…';
    return;
  }

  const summary = getFinancialSummary();
  expenseTotal.textContent = summary.fieldsWithSuppliesCost.length ? formatKzt(summary.supplyExpenses) : '—';
  profitTotal.textContent = summary.fieldsWithProfit.length ? formatKzt(summary.netProfit) : '—';
  const chartFields = fieldRecords.map(field => ({
    field,
    expense:field.suppliesCostPerHa === null ? null : field.areaHa * field.suppliesCostPerHa,
    profit:field.yieldTPerHa === null || field.suppliesCostPerHa === null
      ? null
      : field.areaHa * field.yieldTPerHa * field.pricePerTonKzt - field.areaHa * field.suppliesCostPerHa
  }));
  const maxValue = Math.max(0, ...chartFields.flatMap(item => [item.expense ?? 0, Math.abs(item.profit ?? 0)]));
  chartFields.forEach(({field, expense, profit}) => {
    const row = document.createElement('div');
    row.className = 'finance-row';
    row.setAttribute('role', 'listitem');
    const title = document.createElement('strong');
    title.className = 'finance-field-name';
    title.textContent = field.name;
    const metrics = document.createElement('div');
    metrics.className = 'finance-metrics';
    [
      {label:'Расходы', value:expense, className:'expense'},
      {label:'Чистая прибыль', value:profit, className:profit !== null && profit < 0 ? 'loss' : 'profit'}
    ].forEach(metric => {
      const line = document.createElement('div');
      line.className = 'finance-metric';
      const label = document.createElement('span');
      label.className = 'finance-metric-label';
      label.textContent = metric.label;
      const track = document.createElement('span');
      track.className = 'finance-bar-track';
      const bar = document.createElement('i');
      bar.className = `finance-bar ${metric.className}`;
      bar.style.width = metric.value === null || maxValue === 0 ? '0%' : `${Math.max(2, Math.abs(metric.value) / maxValue * 100)}%`;
      track.append(bar);
      const value = document.createElement('strong');
      value.className = 'finance-metric-value';
      value.textContent = metric.value === null ? '—' : formatKzt(metric.value);
      line.append(label, track, value);
      metrics.append(line);
    });
    row.append(title, metrics);
    chart.append(row);
  });

  const incompleteCosts = fieldRecords.length - summary.fieldsWithSuppliesCost.length;
  note.textContent = fieldRecords.length
    ? `* Прибыль = выручка − расходники; рассчитана для ${summary.fieldsWithProfit.length} из ${fieldRecords.length} полей. ${incompleteCosts ? `Не указаны расходы для ${incompleteCosts} полей. ` : ''}Топливо, труд и прочие затраты не учтены.`
    : 'Добавьте поле, чтобы рассчитать расходы и чистую прибыль.';
}

function renderFarmOverviewStats() {
  const setText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  };
  if (fieldDataState !== 'loaded') {
    const message = fieldDataState === 'error' ? 'Не удалось загрузить данные полей.' : 'Загружаем данные полей…';
    ['overviewTotalArea', 'overviewFieldCount', 'overviewAverageYield', 'overviewExpectedHarvest']
      .forEach(id => setText(id, '—'));
    ['overviewAreaNote', 'overviewFieldNote', 'overviewYieldNote', 'overviewHarvestNote']
      .forEach(id => setText(id, message));
    renderTravelAnalytics();
    return;
  }
  const summary = getFieldSummary();
  const cropCount = new Set(fieldRecords.map(field => field.crop)).size;
  setText('overviewTotalArea', formatFieldNumber(summary.totalArea));
  setText('overviewAreaNote', summary.fieldCount ? `По ${fieldCountLabel(summary.fieldCount)} из списка «Мои поля».` : 'Добавьте поле, чтобы увидеть площадь.');
  setText('overviewFieldCount', fieldCountLabel(summary.fieldCount));
  setText('overviewFieldNote', summary.fieldCount ? 'Данные загружены из сохранённых записей.' : 'Пока нет сохранённых полей.');
  setText('overviewAverageYield', summary.averageYield === null ? '—' : formatFieldNumber(summary.averageYield));
  setText('overviewYieldNote', summary.fieldCount
    ? `Урожайность указана для ${summary.fieldsWithYield} из ${summary.fieldCount} полей.`
    : 'Добавьте поле и укажите урожайность.');
  setText('overviewExpectedHarvest', summary.fieldsWithYield ? formatFieldNumber(summary.expectedHarvest) : '—');
  setText('overviewHarvestNote', summary.fieldsWithYield
    ? `Расчёт доступен для ${summary.fieldsWithYield} из ${summary.fieldCount} полей.`
    : 'Укажите урожайность, чтобы оценить объём урожая.');
  renderTravelAnalytics();
}

function renderFieldCropMix() {
  const donut = document.getElementById('cropMixDonut');
  const legend = document.getElementById('cropMixLegend');
  const totalLabel = document.getElementById('cropMixTotal');
  if (!donut || !legend || !totalLabel) return;
  if (fieldDataState !== 'loaded') {
    donut.style.background = 'conic-gradient(var(--line) 0 100%)';
    totalLabel.textContent = '—';
    legend.replaceChildren();
    const status = document.createElement('span');
    status.textContent = fieldDataState === 'error' ? 'Данные недоступны' : 'Загрузка…';
    legend.append(status);
    return;
  }
  const totalsByCrop = new Map();
  fieldRecords.forEach(field => totalsByCrop.set(field.crop, (totalsByCrop.get(field.crop) || 0) + field.areaHa));
  const sorted = [...totalsByCrop.entries()].sort((a, b) => b[1] - a[1]);
  const grouped = sorted.length > 4
    ? [...sorted.slice(0, 3), ['Другие культуры', sorted.slice(3).reduce((sum, item) => sum + item[1], 0)]]
    : sorted;
  const totalArea = sorted.reduce((sum, item) => sum + item[1], 0);
  const colors = ['#63864a', '#a4bc88', '#d4bf82', '#dce5d4'];
  let offset = 0;
  const segments = grouped.map(([crop, area], index) => {
    const end = offset + (totalArea ? area / totalArea * 100 : 0);
    const segment = `${colors[index % colors.length]} ${offset}% ${end}%`;
    offset = end;
    return segment;
  });
  donut.style.background = segments.length ? `conic-gradient(${segments.join(',')})` : 'conic-gradient(var(--line) 0 100%)';
  totalLabel.textContent = formatFieldNumber(totalArea);
  legend.replaceChildren();
  if (!grouped.length) {
    const empty = document.createElement('span');
    empty.textContent = 'Пока нет полей';
    legend.append(empty);
    return;
  }
  grouped.forEach(([crop, area], index) => {
    const item = document.createElement('div');
    const swatch = document.createElement('i');
    const name = document.createElement('span');
    const share = document.createElement('b');
    swatch.style.backgroundColor = colors[index % colors.length];
    name.textContent = crop;
    share.textContent = `${formatFieldNumber(area / totalArea * 100, 1)}%`;
    item.append(swatch, name, share);
    legend.append(item);
  });
}

function fieldWeatherLocation(field) {
  if (Number.isFinite(field.latitude) && Number.isFinite(field.longitude)) {
    return {
      latitude:field.latitude,
      longitude:field.longitude,
      timezone:field.timezone || 'Asia/Almaty',
      name:field.weatherLocation || field.location || field.name
    };
  }
  const profileLocation = getStoredLocation(supabaseUser ? supabaseProfile || {} : demoAccounts[activeDemoAccount]);
  return profileLocation
    ? {...profileLocation, name:profileLocation.name || profileLocation.city, isFarmFallback:true}
    : null;
}

function makePlanMessage(parent, text, tag = 'p') {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

function appendFieldCalendarSummary(parent, field) {
  const calendar = fieldCalendarSummary(field);
  const strip = document.createElement('div');
  strip.className = 'field-calendar-strip';
  [['Посев', calendar.sowing], ['План уборки', calendar.harvest]].forEach(([label, value]) => {
    const item = document.createElement('div');
    const title = document.createElement('span');
    const date = document.createElement('strong');
    title.textContent = label;
    date.textContent = value;
    item.append(title, date);
    strip.append(item);
  });
  parent.append(strip);
  makePlanMessage(parent, 'Примерные сроки рассчитаны по культуре и могут отличаться по региону, сорту и погоде.', 'small');
}

function fieldWeatherTasks(forecast) {
  const tasks = [];
  if (forecast.wind >= 20) tasks.push('отложить опрыскивание при ветре; перепроверить допустимые условия по инструкции препарата');
  if (forecast.precipitationChance >= 60 || forecast.rainMm >= 5) tasks.push('после осадков осмотреть посевы и не выводить тяжёлую технику на переувлажнённую почву');
  if (forecast.maxTemp >= 30 && forecast.precipitationChance < 30) tasks.push('проверить влажность почвы; поливать только при необходимости и если это предусмотрено хозяйством');
  if (forecast.humidity >= 85) tasks.push('чаще осматривать растения на признаки болезней; влажность сама по себе не является основанием для обработки');
  if (!tasks.length) tasks.push('провести плановый осмотр посевов, отметить влажность почвы и состояние культуры');
  return tasks;
}

function fieldWorkHour(data, hourlyIndices) {
  return hourlyIndices
    .map(hourIndex => ({
      time:data.hourly.time[hourIndex],
      precipitationChance:Number(data.hourly.precipitation_probability?.[hourIndex]),
      precipitation:Number(data.hourly.precipitation?.[hourIndex]),
      temperature:Number(data.hourly.temperature_2m?.[hourIndex]),
      wind:Number(data.hourly.wind_speed_10m?.[hourIndex])
    }))
    .filter(hour => {
      const hourOfDay = Number(hour.time.slice(11, 13));
      return hourOfDay >= 7 && hourOfDay <= 18
        && hour.precipitationChance <= 25
        && hour.precipitation <= 0.1
        && hour.temperature >= 5 && hour.temperature <= 28
        && hour.wind <= 15;
    })
    .sort((a, b) => Math.abs(Number(a.time.slice(11, 13)) - 10) - Math.abs(Number(b.time.slice(11, 13)) - 10))[0]?.time.slice(11, 16) || '';
}

const fieldForecastCache = new Map();
async function fetchFieldForecast(field) {
  const location = fieldWeatherLocation(field);
  if (!location) throw new Error('Для поля не настроено местоположение и в профиле не выбран город.');
  const cacheKey = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)},${location.timezone || 'Asia/Almaty'}`;
  const cached = fieldForecastCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;
  const params = new URLSearchParams({
    latitude:String(location.latitude),
    longitude:String(location.longitude),
    daily:'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max',
    hourly:'relative_humidity_2m,precipitation_probability,precipitation,temperature_2m,wind_speed_10m',
    timezone:location.timezone || 'Asia/Almaty',
    forecast_days:'7',
    wind_speed_unit:'kmh'
  });
  const promise = (async () => {
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`);
    const data = await response.json();
    if (!data.daily?.time?.length || !data.hourly?.time?.length) {
      throw new Error('В ответе Open-Meteo нет почасового или дневного прогноза.');
    }
    return {data, location};
  })();
  fieldForecastCache.set(cacheKey, {expiresAt:Date.now() + 5 * 60 * 1000, promise});
  try {
    return await promise;
  } catch (error) {
    fieldForecastCache.delete(cacheKey);
    throw error;
  }
}

async function loadFieldWeatherPlan(field, panel) {
  panel.replaceChildren();
  appendFieldCalendarSummary(panel, field);
  makePlanMessage(panel, 'Загружаем погодную инструкцию на сегодня…', 'p');
  try {
    const {data, location} = await fetchFieldForecast(field);
    const daily = data.daily;

    panel.replaceChildren();
    appendFieldCalendarSummary(panel, field);
    const source = location.isFarmFallback
      ? `${location.name} (город из профиля; координаты поля не выбраны)`
      : location.name;
    makePlanMessage(panel, `${field.crop} · ${source}`, 'strong');
    makePlanMessage(panel, 'План — общие погодные подсказки, а не схема внесения препаратов или удобрений. Проверяйте состояние культуры и инструкции для неё.', 'p');
    const dayList = document.createElement('ul');
    dayList.className = 'field-plan-days';

    const forecastDays = daily.time.map((day, index) => {
      const hourlyIndices = data.hourly.time
        .map((time, hourIndex) => time.startsWith(day) ? hourIndex : -1)
        .filter(hourIndex => hourIndex >= 0);
      const humidityValues = hourlyIndices
        .map(hourIndex => Number(data.hourly.relative_humidity_2m?.[hourIndex]))
        .filter(Number.isFinite);
      const humidity = humidityValues.length
        ? humidityValues.reduce((sum, value) => sum + value, 0) / humidityValues.length
        : null;
      return {
        day,
        precipitationChance:Number(daily.precipitation_probability_max?.[index]),
        rainMm:Number(daily.precipitation_sum?.[index]),
        wind:Number(daily.wind_speed_10m_max?.[index]),
        maxTemp:Number(daily.temperature_2m_max?.[index]),
        humidity,
        workHour:fieldWorkHour(data, hourlyIndices)
      };
    });

    forecastDays.forEach(forecast => {
      const tasks = fieldWeatherTasks(forecast);
      const date = new Intl.DateTimeFormat('ru-RU', {weekday:'short', day:'numeric', month:'short'})
        .format(new Date(`${forecast.day}T12:00:00`));
      const conditions = [
        Number.isFinite(forecast.precipitationChance) ? `осадки ${Math.round(forecast.precipitationChance)}%` : '',
        Number.isFinite(forecast.rainMm) ? `${formatFieldNumber(forecast.rainMm, 1)} мм` : '',
        Number.isFinite(forecast.wind) ? `ветер до ${Math.round(forecast.wind)} км/ч` : '',
        Number.isFinite(forecast.humidity) ? `средняя влажность воздуха ${Math.round(forecast.humidity)}%` : ''
      ].filter(Boolean).join(' · ');
      const item = document.createElement('li');
      const workTime = forecast.workHour
        ? ` Окно для работ по прогнозу: около ${forecast.workHour}.`
        : ' Подходящего погодного окна для наружных работ по часам не найдено.';
      item.textContent = `${date}: ${tasks.join('; ')}.${workTime}${conditions ? ` Условия: ${conditions}.` : ''}`;
      dayList.append(item);
    });
    const todayForecast = forecastDays[0];
    const todayPanel = document.createElement('section');
    todayPanel.className = 'field-today-instruction';
    makePlanMessage(todayPanel, 'Что сделать сегодня', 'span');
    makePlanMessage(todayPanel, fieldWeatherTasks(todayForecast).join('. '), 'strong');
    makePlanMessage(todayPanel, todayForecast.workHour
      ? `Лучшее погодное окно для работы — около ${todayForecast.workHour}.`
      : 'Подходящего погодного окна для наружных работ по часам сегодня не найдено.', 'small');
    panel.append(todayPanel, dayList);

    const harvestCandidates = forecastDays
      .filter(day => day.precipitationChance <= 30 && day.rainMm <= 1 && day.wind <= 25 && (day.humidity === null || day.humidity <= 75))
      .sort((a, b) => {
        const score = day => day.precipitationChance * 0.45 + day.rainMm * 8 + day.wind * 0.2 + (day.humidity || 0) * 0.05;
        return score(a) - score(b);
      });
    if (harvestCandidates.length) {
      const best = harvestCandidates[0];
      const date = new Intl.DateTimeFormat('ru-RU', {weekday:'long', day:'numeric', month:'long'})
        .format(new Date(`${best.day}T12:00:00`));
      makePlanMessage(panel, `Лучшее погодное окно для уборки (если культура уже созрела): ${date}.`, 'strong');
      makePlanMessage(panel, 'Это не сигнал начинать уборку. Система пока не знает зрелость культуры, влажность зерна, цены и затраты, поэтому не может оценить прибыль или урожайность. Проверьте готовность поля перед решением.', 'p');
    } else {
      makePlanMessage(panel, 'В ближайшем 7-дневном прогнозе нет дня, который проходит базовые погодные условия для уборки (мало осадков, вероятность дождя до 30%, ветер до 25 км/ч).', 'strong');
    }
    makePlanMessage(panel, `Источник: Open-Meteo · прогноз обновлён ${new Intl.DateTimeFormat('ru-RU', {hour:'2-digit', minute:'2-digit'}).format(new Date())}.`, 'small');
  } catch (error) {
    console.error(`Unable to load field weather plan for "${field.name}".`, error);
    panel.replaceChildren();
    appendFieldCalendarSummary(panel, field);
    makePlanMessage(panel, `Не удалось загрузить погодный план: ${error.message || 'неизвестная ошибка'}. Проверьте подключение и повторите попытку.`, 'p');
  }
}

function renderFieldCards() {
  const query = fieldSearch.value.trim().toLocaleLowerCase('ru');
  const currentYear = currentFieldSeasonYear();
  fieldCurrentSeason.textContent = currentYear;
  const visibleFields = fieldRecords.filter(field => {
    const season = fieldSeasonYear(field.createdAt);
    const matchesSeason = fieldFilter !== 'season' || season === currentYear;
    const searchable = `${field.name} ${field.crop} ${field.location} ${field.weatherLocation} ${season}`.toLocaleLowerCase('ru');
    return matchesSeason && searchable.includes(query);
  });
  fieldCards = visibleFields.map(createFieldCard);
  fieldRail.replaceChildren(...fieldCards);
  fieldRail.hidden = visibleFields.length === 0;
  fieldEmpty.hidden = visibleFields.length !== 0;
  fieldRailControls.hidden = visibleFields.length < 2;
  if (visibleFields.length === 0) {
    fieldEmpty.replaceChildren();
    const message = document.createElement('span');
    message.textContent = fieldDataState === 'error'
      ? 'Не удалось загрузить поля. Проверьте подключение к хранилищу и повторите попытку.'
      : fieldDataState === 'loading'
        ? 'Загружаем список полей…'
        : fieldRecords.length
      ? 'По выбранному фильтру поля не найдены.'
      : 'Пока нет полей. Добавьте первое, чтобы начать.';
    fieldEmpty.append(message);
    if (!fieldRecords.length && fieldDataState === 'loaded') {
      const add = document.createElement('button');
      add.type = 'button';
      add.textContent = 'Добавить поле';
      add.addEventListener('click', () => openFieldDialog());
      fieldEmpty.append(add);
    }
  }
  const totalArea = visibleFields.reduce((total, field) => total + field.areaHa, 0);
  fieldResultsCount.textContent = `${fieldCountLabel(visibleFields.length)} · ${formatFieldNumber(totalArea)} га`;
  renderFarmOverviewStats();
  updateRailCount();
}

function railActiveIndex() {
  if (!fieldRail || !fieldCards.length) return 0;
  const center = fieldRail.scrollLeft + fieldRail.clientWidth / 2;
  let best = 0, distance = Infinity;
  fieldCards.forEach((card, i) => {
    const cardCenter = card.offsetLeft + card.offsetWidth / 2;
    if (Math.abs(cardCenter - center) < distance) { distance = Math.abs(cardCenter - center); best = i; }
  });
  return best;
}

function updateRailCount() {
  if (fieldCount) fieldCount.textContent = fieldCards.length
    ? `${String(railActiveIndex()+1).padStart(2,'0')} / ${String(fieldCards.length).padStart(2,'0')}`
    : '00 / 00';
}

function moveRail(delta) {
  const index = Math.max(0, Math.min(fieldCards.length - 1, railActiveIndex() + delta));
  fieldCards[index]?.scrollIntoView({behavior:'smooth', block:'nearest', inline:'center'});
}

fieldSearch.addEventListener('input', renderFieldCards);
document.querySelectorAll('.field-filter').forEach(button => button.addEventListener('click', () => {
  fieldFilter = button.dataset.fieldFilter;
  document.querySelectorAll('.field-filter').forEach(filter => filter.classList.toggle('active', filter === button));
  renderFieldCards();
}));
document.getElementById('fieldPrev')?.addEventListener('click', () => moveRail(-1));
document.getElementById('fieldNext')?.addEventListener('click', () => moveRail(1));
fieldRail?.addEventListener('scroll', updateRailCount, {passive:true});
window.addEventListener('resize', updateRailCount);

fieldForm?.addEventListener('submit', async event => {
  event.preventDefault();
  if (!fieldForm.reportValidity()) return;
  const existing = fieldRecords.find(field => field.id === document.getElementById('fieldId').value);
  const createdAt = existing?.createdAt || new Date().toISOString();
  const values = {
    name:fieldNameInput.value.trim(),
    areaHa:Number(fieldAreaInput.value),
    crop:fieldCropInput.value,
    sowingDate:fieldSowingDateInput.value,
    harvestStart:fieldHarvestStartInput.value,
    harvestEnd:fieldHarvestEndInput.value,
    location:fieldLocationInput.value.trim(),
    weatherLocation:selectedFieldWeatherLocation?.name || '',
    latitude:selectedFieldWeatherLocation?.latitude ?? null,
    longitude:selectedFieldWeatherLocation?.longitude ?? null,
    timezone:selectedFieldWeatherLocation?.timezone || '',
    equipmentCount:nullableFieldNumber(fieldEquipmentInput.value),
    fuelPerHa:nullableFieldNumber(fieldFuelInput.value),
    yieldTPerHa:nullableFieldNumber(fieldYieldInput.value),
    suppliesCostPerHa:nullableFieldNumber(fieldSuppliesCostInput.value),
    pricePerTonKzt:Number(fieldPriceInput.value),
    createdAt
  };
  if (!values.name || !values.location) {
    const invalidInput = values.name ? fieldLocationInput : fieldNameInput;
    invalidInput.setCustomValidity(values.name ? 'Укажите местоположение или ориентир поля.' : 'Введите название поля.');
    invalidInput.reportValidity();
    invalidInput.setCustomValidity('');
    return;
  }
  if (fieldWeatherLocationInput.value.trim() && (!selectedFieldWeatherLocation
    || selectedFieldWeatherLocation.name !== fieldWeatherLocationInput.value.trim())) {
    fieldWeatherLocationStatus.textContent = 'Выберите населённый пункт из списка, чтобы сохранить его координаты.';
    fieldWeatherLocationInput.focus();
    return;
  }
  if (!validDateValue(values.sowingDate) || !validMonthValue(values.harvestStart)
    || !validMonthValue(values.harvestEnd)
    || Boolean(values.harvestStart) !== Boolean(values.harvestEnd)
    || (values.harvestStart && values.harvestEnd && values.harvestStart > values.harvestEnd)) {
    fieldFormError.textContent = 'Укажите корректную дату посева и оба месяца уборки в правильном порядке.';
    fieldFormError.hidden = false;
    return;
  }
  const saveButton = document.getElementById('fieldSaveButton');
  saveButton.disabled = true;
  fieldFormError.hidden = true;
  try {
    let savedField;
    if (supabaseClient && supabaseUser) {
      const row = {
        owner_id:supabaseUser.id,
        name:values.name,
        area_ha:values.areaHa,
        crop:values.crop,
        sowing_date:values.sowingDate || null,
        harvest_start:values.harvestStart ? `${values.harvestStart}-01` : null,
        harvest_end:values.harvestEnd ? `${values.harvestEnd}-01` : null,
        location_label:values.location,
        weather_location:values.weatherLocation,
        latitude:values.latitude,
        longitude:values.longitude,
        timezone:values.timezone || null,
        equipment_count:values.equipmentCount,
        fuel_l_per_ha:values.fuelPerHa,
        avg_yield_t_per_ha:values.yieldTPerHa,
        supplies_cost_per_ha:values.suppliesCostPerHa,
        price_per_t_kzt:values.pricePerTonKzt,
        updated_at:new Date().toISOString()
      };
      const request = existing
        ? supabaseClient.from('farm_fields').update(row).eq('id', existing.id).eq('owner_id', supabaseUser.id)
        : supabaseClient.from('farm_fields').insert(row);
      const {data, error} = await request
        .select('id, name, area_ha, crop, sowing_date, harvest_start, harvest_end, location_label, weather_location, latitude, longitude, timezone, equipment_count, fuel_l_per_ha, avg_yield_t_per_ha, supplies_cost_per_ha, price_per_t_kzt, created_at')
        .single();
      if (error) throw error;
      savedField = mapSupabaseField(data);
      fieldRecords = existing
        ? fieldRecords.map(field => field.id === existing.id ? savedField : field)
        : [savedField, ...fieldRecords];
    } else {
      savedField = {...values, id:existing?.id || window.crypto?.randomUUID?.() || `field-${Date.now()}-${Math.random().toString(36).slice(2)}`};
      const updatedFields = existing
        ? fieldRecords.map(field => field.id === existing.id ? savedField : field)
        : [savedField, ...fieldRecords];
      saveDemoFields(updatedFields);
      fieldRecords = updatedFields;
    }
    fieldDataState = 'loaded';
    fieldDialog.close();
    renderFieldCards();
    renderTodayFieldActivities();
    showAccountNotice(existing ? 'Поле обновлено' : 'Поле добавлено');
  } catch (error) {
    console.error('Unable to save farm field.', error);
    fieldFormError.textContent = `Не удалось сохранить поле: ${error.message || 'неизвестная ошибка'}. Для Supabase проверьте, что выполнен актуальный supabase/schema.sql.`;
    fieldFormError.hidden = false;
  } finally {
    saveButton.disabled = false;
  }
});

document.getElementById('fieldCurrentSeason').textContent = currentFieldSeasonYear();
if (fieldRail) {
  let dragging = false, dragStart = 0, scrollStart = 0, moved = false;
  fieldRail.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button,a,input')) return;
    dragging = true; moved = false; dragStart = e.clientX; scrollStart = fieldRail.scrollLeft;
    fieldRail.setPointerCapture(e.pointerId);
  });
  fieldRail.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - dragStart;
    if (Math.abs(dx) > 4) moved = true;
    if (moved) fieldRail.scrollLeft = scrollStart - dx;
  });
  const stopDrag = () => { dragging = false; };
  fieldRail.addEventListener('pointerup', stopDrag);
  fieldRail.addEventListener('pointercancel', stopDrag);
  fieldRail.addEventListener('lostpointercapture', stopDrag);
  fieldRail.addEventListener('click', e => {
    if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
  }, true);
}
loadFieldData();


// Travel history analytics.
function renderTravelAnalytics(period='all') {
  const history = getRouteHistory();
  const allVisited = history.flatMap(route => route.places
    .filter(place => place.visited)
    .map(place => ({
      ...place,
      visitedAt:place.visitedAt || route.visitedAt,
      routeCurrency:route.currency,
      routeBudget:route.budget
    })));
  let visited = allVisited;
  if (period !== 'all') {
    const days = Number(period);
    const from = Date.now() - days * 24 * 60 * 60 * 1000;
    visited = allVisited.filter(place => new Date(place.visitedAt).getTime() >= from);
  }
  const routeCount = history.length;
  const knownSpent = visited.reduce((sum, place) => sum + (Number(place.estimatedCost) || 0), 0);
  const plannedBudget = history.reduce((sum, route) => sum + (Number(route.budget) || 0), 0);
  const distanceMeters = history.reduce((sum, route) => sum + (Number(route.totalMeters) || 0), 0);

  setOptionalText('travelVisitedCount', String(visited.length));
  setOptionalText('travelVisitedNote', visited.length ? 'Отмечены в истории посещений' : 'История пока пуста');
  setOptionalText('travelRouteCount', String(routeCount));
  setOptionalText('travelRouteNote', routeCount ? 'Маршруты сохранены на устройстве' : 'Маршруты не сохранялись');
  setOptionalText('travelSpentBudget', knownSpent ? formatRouteMoney(knownSpent, visited.find(place => place.routeCurrency)?.routeCurrency || 'KZT') : '—');
  setOptionalText('travelSpentNote', 'По известным ценовым ориентирам');
  setOptionalText('travelDistance', distanceMeters ? (distanceMeters / 1000).toFixed(distanceMeters >= 10000 ? 0 : 1) : '—');
  setOptionalText('travelDistanceNote', 'По сохранённым маршрутам');
  setOptionalText('travelPlannedBudget', plannedBudget ? formatRouteMoney(plannedBudget, history.find(route => route.currency)?.currency || 'KZT') : '—');
  setOptionalText('travelKnownSpent', knownSpent ? formatRouteMoney(knownSpent, visited.find(place => place.routeCurrency)?.routeCurrency || 'KZT') : '—');
  setOptionalText('travelBudgetNote', visited.length ? `Известные расходы по ${visited.length} посещённым местам` : 'Отмечайте посещённые места для расчёта');

  const svg = document.getElementById('travelChart');
  const labels = document.getElementById('travelLabels');
  const tooltip = document.getElementById('travelTooltip');
  if (svg) {
    const buckets = new Map();
    visited.forEach(place => {
      const date = new Date(place.visitedAt);
      const key = period === 'all'
        ? `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`
        : date.toLocaleDateString('ru-RU', {day:'2-digit', month:'2-digit'});
      buckets.set(key, (buckets.get(key) || 0) + 1);
    });
    const entries = [...buckets.entries()].slice(-6);
    if (!entries.length) {
      svg.innerHTML = '<text x="380" y="125" text-anchor="middle" fill="#8f9a89" font-size="14">Посещённые места появятся здесь</text>';
      if (labels) labels.innerHTML = '<span>Нет данных</span>';
      if (tooltip) tooltip.hidden = true;
    } else {
      const W=760,H=250,top=10,bottom=238;
      const max=Math.max(2,...entries.map(([,count])=>count));
      const coords=entries.map(([label,count],index)=>({
        x:index*(W/(entries.length-1||1)),
        y:top+(max-count)/max*(bottom-top),
        label,count
      }));
      const line=coords.map((point,index)=>`${index?'L':'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
      const area=`${line} L ${W} ${bottom} L 0 ${bottom} Z`;
      svg.innerHTML=`<defs><linearGradient id="travelAreaFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#8eaf70" stop-opacity=".34"/><stop offset="100%" stop-color="#8eaf70" stop-opacity=".015"/></linearGradient></defs><path d="${area}" fill="url(#travelAreaFill)"/><path d="${line}" fill="none" stroke="#739653" stroke-width="3"/>${coords.map((point,index)=>`<circle class="chart-point" data-index="${index}" tabindex="0" role="button" aria-label="${point.label}: ${point.count} мест" cx="${point.x}" cy="${point.y}" r="5" fill="#6f934f" stroke="#fff" stroke-width="2"/>`).join('')}`;
      if (labels) labels.innerHTML=entries.map(([label])=>`<span>${label}</span>`).join('');
      setOptionalText('travelChartMax', String(max));
      svg.querySelectorAll('.chart-point').forEach(point=>{
        const show=()=>{const index=Number(point.dataset.index);const item=coords[index];if(tooltip){tooltip.innerHTML=`<b>${item.label}</b><span>Посещено мест: ${item.count}</span>`;tooltip.hidden=false;}};
        point.addEventListener('pointerenter',show);point.addEventListener('focus',show);point.addEventListener('click',show);point.addEventListener('pointerleave',()=>{if(document.activeElement!==point&&tooltip)tooltip.hidden=true;});point.addEventListener('blur',()=>{if(tooltip)tooltip.hidden=true;});
      });
    }
  }

  const topicCounts = {};
  visited.forEach(place => {topicCounts[place.topic || 'Другое']=(topicCounts[place.topic || 'Другое']||0)+1;});
  const topics=Object.entries(topicCounts).sort((a,b)=>b[1]-a[1]).slice(0,4);
  setOptionalText('travelTopicCount', String(visited.length));
  const legend=document.getElementById('travelTopicLegend');
  if(legend){legend.replaceChildren();topics.forEach(([name,count])=>{const row=document.createElement('div');row.innerHTML=`<i></i><span>${name}</span><b>${count}</b>`;legend.append(row);});if(!topics.length){const row=document.createElement('div');row.innerHTML='<i></i><span>Пока нет данных</span><b>0</b>';legend.append(row);}}

  const budgetChart=document.getElementById('travelBudgetChart');
  if (budgetChart) {
    budgetChart.replaceChildren();
    const routes = history.slice(-5).reverse();
    if (!routes.length) {
      appendRouteText(budgetChart,'p','Маршруты ещё не построены.','route-result-budget');
    } else {
      routes.forEach(route => {
        const item=document.createElement('div');
        item.className='health-breakdown';
        appendRouteText(item,'div',
          `${route.origin || 'Маршрут'} · ${formatRouteMoney(route.budget || 0, route.currency || 'KZT')}`,
          'route-stop-address');
        budgetChart.append(item);
      });
    }
  }
  setOptionalText('travelInsightText', visited.length
    ? `Вы отметили ${visited.length} мест. Самые популярные категории: ${topics.slice(0,2).map(([name])=>name).join(', ') || 'ещё не определены'}.`
    : 'После построения маршрута отмечайте места как посещённые для расчёта бюджета и истории.');
  setOptionalText('travelChartCount', String(visited.length));
}

document.querySelectorAll('.period-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.period-btn').forEach(item => item.classList.toggle('active', item === btn));
    renderTravelAnalytics(btn.dataset.period || 'all');
  });
});
renderTravelAnalytics();
document.getElementById('exportAnalytics')?.addEventListener('click',()=>{
  const history=getRouteHistory();
  const visited=history.flatMap(route=>route.places.filter(place=>place.visited).map(place=>({...place,visitedAt:place.visitedAt||route.visitedAt,currency:route.currency||'KZT'})));
  const knownSpent=visited.reduce((sum,place)=>sum+(Number(place.estimatedCost)||0),0);
  const plannedBudget=history.reduce((sum,route)=>sum+(Number(route.budget)||0),0);
  const rows=[
    ['Раздел','Показатель','Значение'],
    ['Локация','Город',analyticsClimateLocation?.city || 'Не указан'],
    ['Локация','Страна',analyticsClimateLocation?.country || 'Не указана'],
    ['Маршруты','Построено маршрутов',history.length],
    ['Маршруты','Посещено мест',visited.length],
    ['Бюджет','Запланировано',plannedBudget ? formatRouteMoney(plannedBudget,history.find(route=>route.currency)?.currency||'KZT') : 'Нет данных'],
    ['Бюджет','Известные расходы',knownSpent ? formatRouteMoney(knownSpent,visited.find(place=>place.currency)?.currency||'KZT') : 'Нет данных'],
    ['Посещения','Название','Тема','Адрес','Дата','Ориентир цены'],
    ...visited.map(place=>['Посещения',place.name,place.topic||'',place.address||'',place.visitedAt,place.estimatedCost===null?'Неизвестно':formatRouteMoney(place.estimatedCost,place.currency||'KZT')])
  ];
  if (analyticsClimateData) {
    rows.push(
      ['Open-Meteo','Период',`${analyticsClimateData.startDate} — ${analyticsClimateData.endDate}`],
      ['Open-Meteo','Средняя температура',`${document.getElementById('climateAverageTemp').textContent} °C`],
      ['Open-Meteo','Осадки за период',`${document.getElementById('climatePrecipTotal').textContent} мм`],
      ['Open-Meteo','Дней с осадками',document.getElementById('climateWetDays').textContent],
      ['История Open-Meteo','Дата','Средняя температура, °C','Минимум, °C','Максимум, °C','Осадки, мм'],
      ...analyticsClimateData.days.map(day=>['История Open-Meteo',day.date,day.mean,day.minimum,day.maximum,day.precipitation])
    );
  } else {
    rows.push(['Open-Meteo','Статус','Климатические данные не загружены']);
  }
  const csv='\ufeff'+rows.map(row=>row.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(';')).join('\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`egos-analytics-${analyticsClimateLocation?.countryCode || 'report'}.csv`;a.click();URL.revokeObjectURL(url);
  showAccountNotice(analyticsClimateData?'Отчёт EGOS с климатическими данными Open-Meteo подготовлен.':'Отчёт подготовлен; данные Open-Meteo пока недоступны.');
});

const assistantForm = document.getElementById('assistantForm');
const assistantInput = document.getElementById('assistantInput');
const assistantMessages = document.getElementById('assistantMessages');
const assistantSendButton = document.getElementById('assistantSend');
const assistantStatus = document.getElementById('assistantStatus');
const assistantConnection = document.getElementById('assistantConnection');
const assistantHistory = [];
let assistantRequestPending = false;

if (assistantStatus) assistantStatus.textContent = 'Klinch · настройте ключ';
if (assistantConnection) assistantConnection.innerHTML = '<i></i>Klinch через защищённый сервер';

function appendAssistantMessage(role, text) {
  const message = document.createElement('div');
  message.className = `message ${role === 'user' ? 'user-message' : role === 'error' ? 'assistant-error' : 'bot-message'}`;
  message.textContent = text;
  assistantMessages.append(message);
  assistantMessages.scrollTop = assistantMessages.scrollHeight;
}

async function assistantErrorText(error) {
  const response = error?.context;
  if (response && typeof response.clone === 'function') {
    try {
      const body = await response.clone().json();
      if (typeof body?.error === 'string') return body.error;
    } catch (parseError) {
      console.warn('Unable to parse the assistant error response.', parseError);
    }
  }
  return error?.message || 'Не удалось получить ответ от помощника.';
}

function applyAssistantRouteActions(actions) {
  if (!Array.isArray(actions) || !actions.length) return;
  let shouldRebuild = false;
  actions.forEach(action => {
    if (!action || typeof action !== 'object') return;
    const value = action.value;
    switch (action.type) {
      case 'set_total_minutes': {
        const input = document.getElementById('routeDuration');
        if (input && Number.isFinite(Number(value))) input.value = String(Math.max(30, Math.min(960, Number(value))));
        break;
      }
      case 'set_budget': {
        const input = document.getElementById('routeBudget');
        if (input && Number.isFinite(Number(value))) input.value = String(Math.max(0, Number(value)));
        break;
      }
      case 'set_place_count': {
        const input = document.getElementById('routePlaceCount');
        if (input && Number.isFinite(Number(value))) {
          input.value = String(Math.max(1, Math.min(8, Number(value))));
          renderRouteDurationInputs();
        }
        break;
      }
      case 'set_visit_duration': {
        const inputs = [...document.querySelectorAll('#routeDurationList input')];
        const values = Array.isArray(value) ? value : inputs.map(() => value);
        inputs.forEach((input, index) => {
          const duration = Number(values[index]);
          if (Number.isFinite(duration)) input.value = String(Math.max(5, Math.min(360, duration)));
        });
        break;
      }
      case 'set_travel_mode': {
        const input = document.getElementById('routeTravelMode');
        if (input && (value === 'WALK' || value === 'DRIVE')) input.value = value;
        break;
      }
      case 'set_currency': {
        const input = document.getElementById('routeCurrency');
        if (input && ['KZT','USD','EUR'].includes(value)) input.value = value;
        break;
      }
      case 'set_topics':
        if (Array.isArray(value)) {
          const allowed = new Set(['history','music','nature','travel','architecture','science']);
          routeTopicInputs.forEach(input => {
            input.checked = value.some(topic => typeof topic === 'string' && allowed.has(topic) && topic === input.value);
          });
        }
        break;
      case 'rebuild':
        shouldRebuild = value !== false;
        break;
    }
  });
  if (shouldRebuild) {
    appendAssistantMessage('assistant', 'Применяю изменения и перестраиваю маршрут…');
    window.setTimeout(() => {
      if (routeForm?.checkValidity()) routeForm.requestSubmit();
    }, 250);
  }
}

async function sendAssistantQuestion(question) {
  const message = question.trim();
  if (!message || assistantRequestPending) return;
  if (!supabaseClient) {
    appendAssistantMessage('error', 'Сначала настройте подключение Supabase и перезагрузите страницу.');
    return;
  }
  if (!supabaseUser) {
    appendAssistantMessage('error', 'Войдите в аккаунт Supabase, чтобы пользоваться помощником маршрутов.');
    openAuthDialog();
    return;
  }

  assistantRequestPending = true;
  assistantInput.value = '';
  assistantSendButton.disabled = true;
  assistantInput.disabled = true;
  appendAssistantMessage('user', message);
  assistantStatus.textContent = 'Klinch · отправляем запрос';
  assistantConnection.textContent = 'Анализирую параметры маршрута…';
  try {
    const {data, error} = await supabaseClient.functions.invoke('egos-ai-assistant', {
      body:{
        message,
        fields:[],
        route:{
          parameters:{
            durationMinutes:Number(document.getElementById('routeDuration')?.value),
            placeCount:Number(document.getElementById('routePlaceCount')?.value),
            budget:Number(document.getElementById('routeBudget')?.value),
            currency:document.getElementById('routeCurrency')?.value,
            travelMode:document.getElementById('routeTravelMode')?.value,
            origin:routeOriginInput?.value?.trim(),
            visitDurationMinutes:[...document.querySelectorAll('#routeDurationList input')]
              .map(input => Number(input.value))
              .filter(Number.isFinite),
            travelBetweenPointsMinutes:Array.isArray(latestRoutePlan?.places)
              ? latestRoutePlan.places.map(place => Number(place.travelFromPreviousMinutes) || 0)
              : [],
            travelBetweenPointsTotalMinutes:Array.isArray(latestRoutePlan?.places)
              ? latestRoutePlan.places.reduce((total, place) => total + (Number(place.travelFromPreviousMinutes) || 0), 0)
              : 0,
            travelMinutesIncludingReturn:Number(latestRoutePlan?.summary?.travelMinutes) || 0,
            returnMinutes:Number(latestRoutePlan?.summary?.returnMinutes) || 0,
            visitMinutes:Number(latestRoutePlan?.summary?.visitMinutes) || 0,
            calculatedTotalMinutes:Number(latestRoutePlan?.summary?.totalMinutes) || 0,
            topics:routeTopicInputs.filter(input => input.checked).map(input => input.value)
          },
          plan:latestRoutePlan
        },
        history:assistantHistory.slice(-8)
      }
    });
    if (error) throw error;
    if (typeof data?.answer !== 'string' || !data.answer.trim()) {
      throw new Error('Сервер помощника вернул пустой ответ.');
    }
    assistantHistory.push({role:'user', content:message}, {role:'assistant', content:data.answer});
    appendAssistantMessage('assistant', data.answer);
    applyAssistantRouteActions(Array.isArray(data.actions) ? data.actions : []);
    assistantStatus.textContent = 'Klinch · подключён';
    assistantConnection.textContent = latestRoutePlan ? 'Маршрут и история в контексте' : 'Помощник готов к маршруту';
  } catch (error) {
    console.error('EGOS AI request failed.', error);
    appendAssistantMessage('error', `Не удалось получить ответ: ${await assistantErrorText(error)}`);
    assistantStatus.textContent = 'Klinch · проверьте настройки';
    assistantConnection.textContent = 'Не удалось подключиться';
  } finally {
    assistantRequestPending = false;
    assistantSendButton.disabled = false;
    assistantInput.disabled = false;
    assistantInput.focus();
  }
}

assistantForm?.addEventListener('submit', event => {
  event.preventDefault();
  sendAssistantQuestion(assistantInput.value);
});
document.querySelectorAll('.suggestion[data-prompt]').forEach(button => {
  button.addEventListener('click', () => sendAssistantQuestion(button.dataset.prompt || ''));
});

// A shared flowing-line backdrop and click ripples across every section.
const ambientCanvas = document.getElementById('ambientLines');
const ambientContext = ambientCanvas?.getContext('2d');
const heroPhoto = document.querySelector('.hero-photo');
heroPhoto?.addEventListener('error', () => { heroPhoto.hidden = true; }, {once:true});
if (ambientCanvas && ambientContext) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pointer = { x: 0, y: 0, active: false };
  let width = 0;
  let height = 0;
  let time = 0;
  let animationFrame = 0;
  const lineCount = 30;

  function drawAmbientLines() {
    ambientContext.clearRect(0, 0, width, height);
    ambientContext.lineWidth = 1;
    for (let i = 0; i < lineCount; i++) {
      const position = i / (lineCount - 1) - 0.5;
      ambientContext.globalAlpha = 0.035 + (1 - Math.abs(position) * 2) * 0.075;
      ambientContext.beginPath();
      for (let step = 0; step <= 64; step++) {
        const progress = step / 64;
        const x = progress * width;
        const wave = Math.sin(progress * Math.PI * 2 + time * 0.38 + position * 2.4);
        const twist = Math.cos((progress - 0.28 - Math.sin(time * 0.18) * 0.08) * Math.PI + position * 2.2);
        let y = height * 0.5 + position * Math.min(height * 0.88, width * 0.52) * twist + wave * height * 0.035;
        if (pointer.active) {
          const dx = x - pointer.x;
          const dy = y - pointer.y;
          const falloff = Math.exp(-(dx * dx + dy * dy) / 22000);
          y += (dy / (Math.abs(dy) + 24)) * falloff * 34;
        }
        if (step === 0) ambientContext.moveTo(x, y);
        else ambientContext.lineTo(x, y);
      }
      ambientContext.strokeStyle = '#77936b';
      ambientContext.stroke();
    }
    ambientContext.globalAlpha = 1;
  }

  function resizeAmbientCanvas() {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    ambientCanvas.width = Math.round(width * pixelRatio);
    ambientCanvas.height = Math.round(height * pixelRatio);
    ambientContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawAmbientLines();
  }

  function animateAmbient(now) {
    animationFrame = 0;
    time = now / 1000;
    drawAmbientLines();
    if (!document.hidden && !reduceMotion) animationFrame = requestAnimationFrame(animateAmbient);
  }

  function startAmbientAnimation() {
    if (!document.hidden && !reduceMotion && !animationFrame) animationFrame = requestAnimationFrame(animateAmbient);
  }

  window.addEventListener('resize', resizeAmbientCanvas);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) startAmbientAnimation();
    else if (animationFrame) {
      cancelAnimationFrame(animationFrame);
      animationFrame = 0;
    }
  });
  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || reduceMotion) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
    if (!animationFrame) drawAmbientLines();
  });
  document.addEventListener('pointerleave', () => {
    pointer.active = false;
    if (!animationFrame) drawAmbientLines();
  });
  document.addEventListener('click', event => {
    if (reduceMotion) return;
    const ripple = document.createElement('span');
    ripple.className = 'ambient-ripple';
    ripple.style.left = `${event.clientX}px`;
    ripple.style.top = `${event.clientY}px`;
    document.body.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), {once:true});
  });
  resizeAmbientCanvas();
  startAmbientAnimation();
}
