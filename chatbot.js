/* ============================================================
   돈 프리미어 고객응대 챗봇 '돈프 안내봇'
   - 서버비 0원: 정적 JSON(chatbot-data.json) + 브라우저 내 키워드 매칭
   - 네이버 플레이스 2026-12-30 실측 스냅샷 기준 (CORS 제약으로 실시간 크롤링 없음)
   - 영업 상태는 Asia/Seoul 현재 시각으로 실시간 계산
   ============================================================ */
(function () {
  'use strict';

  var DATA_URL = 'chatbot-data.json?v=3';
  var AVATAR_HTML =
    '<picture>' +
    '<source srcset="assets/character-tonkatsu.webp" type="image/webp" />' +
    '<img src="assets/character-tonkatsu.jpg" alt="돈 프리미어 마스코트 돈프" width="42" height="42" loading="lazy" decoding="async" />' +
    '</picture>';

  var SKELETON =
    '<button type="button" class="dp-chat-fab" id="dpChatFab" aria-controls="dpChatPanel" aria-expanded="false" aria-label="돈 프리미어 매장 안내 봇 열기">' +
      '<span class="dp-chat-fab-avatar">' +
        AVATAR_HTML +
        '<span class="dp-chat-dot" id="dpFabDot" data-tone="closed"></span>' +
      '</span>' +
      '<span class="dp-chat-fab-text">' +
        '<span class="dp-chat-fab-title" id="dpFabTitle">매장 안내 봇</span>' +
        '<span class="dp-chat-fab-sub"><span class="dp-chat-dot" id="dpFabSubDot" data-tone="closed"></span><span id="dpFabStatus">영업 상태 확인 중</span></span>' +
      '</span>' +
    '</button>' +
    '<section class="dp-chat-panel" id="dpChatPanel" role="dialog" aria-modal="false" aria-labelledby="dpChatTitle" hidden>' +
      '<header class="dp-chat-header">' +
        '<span class="dp-chat-header-avatar">' + AVATAR_HTML + '</span>' +
        '<div class="dp-chat-header-info">' +
          '<strong class="dp-chat-header-title" id="dpChatTitle">돈 프리미어 안내봇</strong>' +
          '<span class="dp-chat-status-badge"><span class="dp-chat-dot" id="dpHeaderDot" data-tone="closed"></span><span id="dpHeaderStatus">영업 상태 확인 중</span></span>' +
        '</div>' +
        '<button type="button" class="dp-chat-close" id="dpChatClose" aria-label="채팅창 닫기">✕</button>' +
      '</header>' +
      '<div class="dp-chat-messages" id="dpChatMessages" role="log" aria-live="polite" aria-relevant="additions"></div>' +
      '<div class="dp-chat-quick" id="dpChatQuick" aria-label="빠른 질문"></div>' +
      '<form class="dp-chat-form" id="dpChatForm" autocomplete="off">' +
        '<input class="dp-chat-input" id="dpChatInput" type="text" name="q" maxlength="200" placeholder="궁금한 점을 물어보세요 (예: 주차 있어요?)" aria-label="질문 입력" enterkeyhint="send" />' +
        '<button class="dp-chat-send" type="submit">전송</button>' +
      '</form>' +
    '</section>';

  var ERROR_DATA = {
    __error: true,
    source: { note: '2026-12-30 기준 네이버 플레이스 정보' },
    links: {
      phone: { label: '전화 걸기 (02-3411-6231)', url: 'tel:0234116231' },
      naverReservation: { label: '네이버 플레이스', url: 'https://m.place.naver.com/restaurant/1067291443', primary: true }
    },
    chips: [],
    ui: {
      launcherTitle: '매장 안내 봇',
      greeting: '',
      loadingError: '안내 데이터를 불러오지 못했어요. 번거로우시더라도 매장으로 전화(02-3411-6231) 주시면 친절히 안내해 드립니다.',
      fallback: '죄송해요, 지금은 안내를 불러오지 못했어요. 매장으로 전화(02-3411-6231) 주시면 친절히 안내해 드립니다.'
    }
  };

  var DAY_NAMES = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  var STATUS_FALLBACK_LABELS = {
    open: '지금 영업 중',
    break: '브레이크타임 중',
    lastOrder: '오늘 라스트오더 마감',
    closedDay: '오늘은 정기휴무(월요일)',
    preOpen: '오픈 전',
    afterClose: '오늘 영업 종료'
  };

  var data = null;
  var elCache = {};
  var greeted = false;
  var composing = false;
  var queue = Promise.resolve();

  /* ---------------- 유틸 ---------------- */
  function normalize(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .replace(/[\s·・.,!?~'"“”‘’()\[\]{}<>:;\/\\\-_+=|@#$%^&*]/g, '');
  }

  function normList(arr) {
    return (arr || []).map(normalize).filter(function (k) { return k.length > 0; });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function toMin(hhmm) {
    var p = String(hhmm).split(':');
    return Number(p[0]) * 60 + Number(p[1]);
  }

  function getKstNow() {
    var fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Seoul',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
      hourCycle: 'h23', weekday: 'short'
    });
    var parts = {};
    fmt.formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
    var map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    var hour = Number(parts.hour);
    if (hour === 24) hour = 0;
    return {
      dateStr: parts.year + '-' + parts.month + '-' + parts.day,
      weekday: map[parts.weekday],
      minutes: hour * 60 + Number(parts.minute)
    };
  }

  function nextOpenDayLabel(weekday, openDays) {
    for (var i = 1; i <= 7; i++) {
      var d = (weekday + i) % 7;
      if (openDays.indexOf(d) !== -1) return DAY_NAMES[d];
    }
    return '다음 영업일';
  }

  /* ---------------- 실시간 영업 상태 (KST) ---------------- */
  function getStatus(now) {
    var h = data.hours;
    var labels = (h.statusLabels || STATUS_FALLBACK_LABELS);
    var openM = toMin(h.open);
    var closeM = toMin(h.close);
    var brS = toMin(h.breakStart);
    var brE = toMin(h.breakEnd);
    var loM = toMin(h.lastOrder);
    var m = now.minutes;

    if (h.openDays.indexOf(now.weekday) === -1) {
      return {
        key: 'closedDay',
        tone: 'closed',
        label: labels.closedDay || STATUS_FALLBACK_LABELS.closedDay,
        detail: h.closedLabel + '은 정기휴무입니다. 다음 영업일(' + nextOpenDayLabel(now.weekday, h.openDays) + ') ' + h.open + '에 문을 엽니다.'
      };
    }
    if (m < openM) {
      return {
        key: 'preOpen',
        tone: 'closed',
        label: labels.preOpen || STATUS_FALLBACK_LABELS.preOpen,
        detail: '오늘은 ' + h.open + '에 오픈합니다. 브레이크타임 ' + h.breakStart + '~' + h.breakEnd + ' · 라스트오더 ' + h.lastOrder
      };
    }
    if (m < brS) {
      return {
        key: 'open',
        tone: 'open',
        label: labels.open || STATUS_FALLBACK_LABELS.open,
        detail: '오늘 ' + h.breakStart + '까지 영업 후 브레이크타임(' + h.breakStart + '~' + h.breakEnd + '), ' + h.breakEnd + '에 다시 오픈합니다.'
      };
    }
    if (m < brE) {
      return {
        key: 'break',
        tone: 'warn',
        label: labels.break || STATUS_FALLBACK_LABELS.break,
        detail: '브레이크타임 중입니다. ' + h.breakEnd + '에 다시 오픈합니다. (라스트오더 ' + h.lastOrder + ')'
      };
    }
    if (m < loM) {
      return {
        key: 'open',
        tone: 'open',
        label: labels.open || STATUS_FALLBACK_LABELS.open,
        detail: '라스트오더 ' + h.lastOrder + ' · ' + h.close + '에 영업을 마칩니다.'
      };
    }
    if (m < closeM) {
      return {
        key: 'lastOrder',
        tone: 'warn',
        label: labels.lastOrder || STATUS_FALLBACK_LABELS.lastOrder,
        detail: '오늘 라스트오더(' + h.lastOrder + ')가 마감되었습니다. ' + h.close + '에 영업을 마칩니다.'
      };
    }
    return {
      key: 'afterClose',
      tone: 'closed',
      label: labels.afterClose || STATUS_FALLBACK_LABELS.afterClose,
      detail: '오늘 영업이 종료되었습니다. 다음 영업일(' + nextOpenDayLabel(now.weekday, h.openDays) + ') ' + h.open + '에 오픈합니다.'
    };
  }

  /* ---------------- 키워드 사전 (한국어 동의어·줄임말) ---------------- */
  var KW = {
    hours: normList([
      '영업', '영업시간', '영업중', '영업해', '영업하', '몇시', '몇시까지', '언제까지',
      '오픈', '오픈시간', '브레이크', '브레이크타임', '라스트오더', '휴무', '쉬는날', '쉬나', '쉬어', '쉬는',
      '문닫', '문여', '문열', '닫나', '닫아', '닫았', '열었', '열어', '열려', '여나', '여세요',
      '마감', '마감시간', '점심시간', '저녁몇시'
    ]),
    news: normList([
      '이벤트', '소식', '행사', '혜택', '무료', '쿠폰', '공지', '12월', '연말',
      '크리스마스', '성탄', '신정', '새해', '증정', '음료'
    ]),
    reservation: normList([
      '예약', '단체', '단체석', '대관', '모임', '모임석', '회식', '생일', '기념일',
      '46인', '46명', '자리', '웨이팅', '대기', '인원', '룸', '파티', '송년'
    ]),
    rental: normList([
      '대관', '단체', '단체석', '단체모임', '모임', '회식', '송년', '파티', '룸',
      '예약금', '보증금', '환불', '취소', '최소보장', '공간료', '시간연장', '연장',
      '견적', '대관료', '대관요금'
    ]),
    location: normList([
      '위치', '주소', '어디', '오시는길', '오시는', '찾아가', '찾아오', '가는길',
      '대청역', '일원역', '삼성서울병원', '길찾기', '지도', '출구', '호선', '일원로',
      '주차', '주차장', '파킹', '몇층', '2층', '건물', '네이버맵', '카카오맵'
    ]),
    facilities: normList([
      '유아의자', '아기의자', '의자', '화장실', '와이파이', 'wifi', '무선인터넷',
      '간편결제', '제로페이', '지역화폐', '카드결제', '카드', '현금', '1인석', '혼밥', '혼자',
      '편의시설', '편의', '시설', '포장', '배달', '테이크아웃', '가져가', '실내', '주차', '주차장'
    ]),
    corkage: normList(['콜키지', '와인', '병당', '코키지']),
    review: normList(['리뷰', '후기', '별점', '평점', '평가']),
    contact: normList(['전화', '번호', '연락', '카톡', '카카오톡', '인스타', '틱톡', 'sns', '채널']),
    about: normList([
      '어떤집', '어떤곳', '어떤음식', '소개', '돈프', '마스코트', '캐릭터', '얼룩도야지',
      'ybd', '원산지', '국내산', '개업', '창업', '유래', '브랜드', '2021'
    ]),
    pasta: normList(['파스타', '스파게티']),
    beer: normList(['맥주', '생맥주', '아사히', '카스', '술', '주류', '한잔', '반주', '소주', '사케', '하이볼', '막걸리']),
    katsu: normList(['돈카츠', '돈까스', '돈가스', '카츠', '돈카츠류', '돈까스류']),
    kids: normList(['아이', '아이들', '어린이', '키즈', '유아메뉴', '아기', '애기', 'child', 'kids']),
    spicy: normList(['매운', '매워', '맵게', '매콤', '스파이시', '화끈', '매운맛']),
    recommend: normList(['추천', '시그니처', '인기', '베스트', '맛있', '처음', '뭘먹', '뭐먹', '뭐가좋', '고르기', '메뉴추천']),
    softMenu: normList(['뭐있', '뭐가있', '뭐팔', '뭐파', '뭐나와', '판매'])
  };
  var EXPLICIT_MENU = normList(['메뉴', '가격표', '메뉴판', '전체메뉴', '전메뉴']);
  var NEWS_STRONG = /소식|연말|12월|크리스마스|성탄|신정|새해|쿠폰|공지/;
  var CONTACT_KEEP = /카톡|카카오톡|인스타|틱톡|sns|번호|채널/;
  var PLACE_TERM = /주차|포장|배달|와이파이|유아의자|화장실/;

  function scoreKeywords(q, list, skipFn) {
    var s = 0;
    for (var i = 0; i < list.length; i++) {
      var k = list[i];
      if (skipFn && skipFn(k)) continue;
      if (q.indexOf(k) !== -1) s += k.length;
    }
    return s;
  }

  function hasKeyword(q, list) {
    for (var i = 0; i < list.length; i++) {
      if (q.indexOf(list[i]) !== -1) return true;
    }
    return false;
  }

  /* ---------------- 메뉴 매칭 ---------------- */
  function findMenuItems(q) {
    var matches = [];
    data.menu.forEach(function (it) {
      var nameN = normalize(it.name);
      var best = 0;
      if (nameN && q.indexOf(nameN) !== -1) best = Math.max(best, nameN.length);
      (it.aliases || []).forEach(function (a) {
        var aN = normalize(a);
        if (aN && q.indexOf(aN) !== -1) best = Math.max(best, aN.length);
      });
      // 짧은 검색어("우동", "치즈", "맥주" 등)가 메뉴 이름에 들어 있으면 그 메뉴들로 안내
      if (q.length >= 2 && q.length <= 8 && nameN.indexOf(q) !== -1) best = Math.max(best, q.length);
      if (best > 0) matches.push({ item: it, len: best });
    });
    if (!matches.length) return [];
    var maxLen = 0;
    matches.forEach(function (m) { if (m.len > maxLen) maxLen = m.len; });
    return matches.filter(function (m) { return m.len === maxLen; }).map(function (m) { return m.item; });
  }

  function fmtPrice(n) {
    return Number(n).toLocaleString('ko-KR') + '원';
  }

  function findMenuItemByName(name) {
    for (var i = 0; i < data.menu.length; i++) {
      if (data.menu[i].name === name) return data.menu[i];
    }
    return null;
  }

  function limitedEvents() {
    return (data.news || []).filter(function (n) { return !!n.until; });
  }

  function activeLimitedEvents(todayStr) {
    return limitedEvents().filter(function (n) { return todayStr <= n.until; });
  }

  /* ---------------- 답변(섹션) 생성 ---------------- */
  function statusLine(st) {
    return { style: 'status', tone: st.tone, text: st.label, detail: st.detail };
  }

  function buildItemSection(items, todayStr) {
    var lines = [];
    var hasBeer = false;
    items.forEach(function (it) { if ((it.tags || []).indexOf('beer') !== -1) hasBeer = true; });

    if (items.length === 1) {
      var it = items[0];
      lines.push({ style: 'strong', text: fmtPrice(it.price) });
      lines.push(it.desc);
      lines.push({ style: 'small', text: it.categoryLabel + ' · 가격은 매장 상황에 따라 달라질 수 있습니다.' });
    } else {
      items.forEach(function (item) {
        lines.push({ style: 'item', text: item.name + ' — ' + fmtPrice(item.price) + ' · ' + item.desc });
      });
    }

    if (hasBeer) {
      var active = activeLimitedEvents(todayStr);
      var limited = limitedEvents();
      if (active.length) {
        active.forEach(function (n) {
          lines.push({ style: 'strong', text: '🎉 ' + n.badge + ': ' + n.text });
        });
      } else if (limited.length) {
        lines.push({ style: 'small', text: limited[0].expiredText });
      }
    }

    return {
      id: 'menu-item',
      title: items.length === 1 ? items[0].name : '메뉴 가격 안내',
      lines: lines,
      actions: ['naverReservation', 'phone']
    };
  }

  function buildKatsuSection() {
    var items = data.menu.filter(function (it) { return it.category === 'katsu'; });
    var lines = items.map(function (it) {
      return { style: 'item', text: it.name + ' — ' + fmtPrice(it.price) };
    });
    lines.push({ style: 'small', text: '모든 돈카츠는 주문 후 튀겨내 제공합니다. 대표 메뉴는 등심앤안심·치즈카츠·히레카츠입니다.' });
    return { id: 'menu-katsu', title: '돈카츠 메뉴 (' + items.length + '종)', lines: lines, actions: ['naverReservation', 'phone'] };
  }

  function buildPastaSection() {
    var items = data.menu.filter(function (it) { return (it.tags || []).indexOf('pasta') !== -1; });
    var lines = items.map(function (it) {
      return { style: 'item', text: it.name + ' — ' + fmtPrice(it.price) + ' · ' + it.desc };
    });
    return { id: 'menu-pasta', title: '파스타 메뉴', lines: lines, actions: ['naverReservation', 'phone'] };
  }

  function buildBeerSection(q, todayStr) {
    var items = data.menu.filter(function (it) { return (it.tags || []).indexOf('beer') !== -1; });
    var lines = items.map(function (it) {
      return { style: 'item', text: it.name + ' — ' + fmtPrice(it.price) + ' · ' + it.desc };
    });
    var active = activeLimitedEvents(todayStr);
    var limited = limitedEvents();
    if (active.length) {
      active.forEach(function (n) {
        lines.push({ style: 'strong', text: '🎉 ' + n.badge + ': ' + n.text });
      });
    } else if (limited.length) {
      lines.push({ style: 'small', text: limited[0].expiredText });
    }
    if (/소주|사케|하이볼|막걸리|청주/.test(q)) {
      lines.push({ style: 'small', text: '소주 등 그 밖의 주류는 준비 상황이 다를 수 있으니 매장으로 문의해 주세요.' });
    }
    return { id: 'menu-beer', title: '생맥주·주류', lines: lines, actions: ['naverReservation', 'phone'] };
  }

  function buildKidsSection() {
    var items = data.menu.filter(function (it) { return (it.tags || []).indexOf('kids') !== -1; });
    var lines = items.map(function (it) {
      return { style: 'item', text: it.name + ' — ' + fmtPrice(it.price) };
    });
    lines.push({ style: 'small', text: '매장에 유아의자가 준비되어 있으니 편하게 방문해 주세요. 매운맛 없는 메뉴로 골라 드시기 좋습니다.' });
    return { id: 'menu-kids', title: '아이와 함께 오시기 좋은 메뉴', lines: lines, actions: ['naverReservation', 'phone'] };
  }

  function buildSpicySection() {
    var items = data.menu.filter(function (it) { return (it.tags || []).indexOf('spicy') !== -1; });
    var lines = items.map(function (it) {
      return { style: 'item', text: it.name + ' — ' + fmtPrice(it.price) + ' · ' + it.desc };
    });
    lines.push({ style: 'small', text: '매운 음식이 부담스러우시면 등심카츠·히레카츠처럼 순한 메뉴도 있어요.' });
    return { id: 'menu-spicy', title: '매운 메뉴', lines: lines, actions: ['naverReservation', 'phone'] };
  }

  function buildRecommendSection() {
    var lines = [];
    (data.signature || []).forEach(function (name) {
      var it = findMenuItemByName(name);
      if (it) lines.push({ style: 'item', text: it.name + ' — ' + fmtPrice(it.price) + ' · ' + it.desc });
    });
    lines.push({ style: 'small', text: '처음 오셨다면 등심앤안심(15,900원)과 치즈카츠(14,900원) 조합을 많이 찾으세요.' });
    return { id: 'menu-recommend', title: '돈 프리미어 대표 메뉴', lines: lines, actions: ['naverReservation', 'phone'] };
  }

  function buildFullMenuSection() {
    var order = ['katsu', 'steak', 'noodle', 'side'];
    var labels = { katsu: '돈카츠', steak: '스테이크·함박', noodle: '면·파스타', side: '사이드·주류' };
    var lines = [];
    order.forEach(function (cat) {
      var items = data.menu.filter(function (it) { return it.category === cat; });
      if (!items.length) return;
      lines.push({ style: 'cat', text: labels[cat] + ' (' + items.length + ')' });
      items.forEach(function (it) {
        lines.push({ style: 'item', text: it.name + ' — ' + fmtPrice(it.price) });
      });
    });
    lines.push({ style: 'small', text: '총 ' + data.menu.length + '종 · 가격은 매장 상황에 따라 달라질 수 있습니다.' });
    return { id: 'menu-full', title: '돈 프리미어 전 메뉴 (' + data.menu.length + '종)', lines: lines, actions: ['naverReservation', 'phone'] };
  }

  function buildHoursSection(st) {
    var h = data.hours;
    return {
      id: 'hours',
      title: '영업시간 안내',
      lines: [
        statusLine(st),
        h.daysLabel + ' ' + h.open + ' ~ ' + h.close + ' (브레이크타임 ' + h.breakStart + ' ~ ' + h.breakEnd + ' · 라스트오더 ' + h.lastOrder + ')',
        '정기휴무: ' + h.closedLabel,
        '특별 안내: ' + h.specialNote,
        { style: 'small', text: data.source.note }
      ],
      actions: ['naverReservation', 'phone']
    };
  }

  function buildNewsSection(todayStr) {
    var lines = [];
    (data.news || []).forEach(function (n) {
      var expired = n.until && todayStr > n.until;
      if (expired) {
        lines.push({ style: 'item', text: '[' + n.badge + '] ' + n.expiredText });
      } else {
        lines.push({ style: 'item', text: '[' + n.badge + '] ' + n.title + ' — ' + n.text });
      }
    });
    lines.push({ style: 'small', text: data.source.note + ' · 진행 상황은 매장 확인을 권장합니다.' });
    return { id: 'news', title: '매장 소식·이벤트', lines: lines, actions: ['naverReservation', 'kakaoChannel'] };
  }

  function buildReservationSection() {
    var s = data.store;
    var r = data.reservation;
    var rv = data.reviewEvent;
    return {
      id: 'reservation',
      title: '예약·단체 안내',
      lines: [
        '네이버 예약 또는 전화로 예약하실 수 있습니다.',
        { style: 'item', text: '전화 예약·문의: ' + s.phone + ' / 네이버 안심번호 ' + s.naverPhone },
        { style: 'item', text: '단체석: ' + r.groupSeats },
        { style: 'item', text: '생일·기념일: ' + r.anniversary },
        { style: 'item', text: '리뷰 이벤트: ' + rv.text + ' (' + rv.caution + ')' },
        { style: 'small', text: '카카오톡 채널에서도 새 소식과 쿠폰을 받아보실 수 있어요.' }
      ],
      actions: ['naverReservation', 'phone', 'kakaoChannel']
    };
  }

  function buildRentalSection() {
    var r = data.rental;
    if (!r) return buildReservationSection();
    var lines = [];
    if (r.subtitle) lines.push({ style: 'strong', text: r.subtitle });
    lines.push({ style: 'cat', text: '시간대별 최소 보장 금액 (식대 포함)' });
    (r.slots || []).forEach(function (s) {
      lines.push({ style: 'item', text: s.label + ' — ' + s.price + (s.note ? ' (' + s.note + ')' : '') });
    });
    lines.push({ style: 'cat', text: '추가 조건·유의사항' });
    (r.terms || []).forEach(function (t) {
      lines.push({ style: 'item', text: t.label + ': ' + t.text });
    });
    var foot = r.footnote || '';
    lines.push({ style: 'small', text: (foot ? foot + ' ' : '') + '예약·문의: 전화 ' + data.store.phone + ' 또는 네이버 예약으로 안내해 드립니다.' });
    return {
      id: 'rental',
      title: r.title || '단체 대관 요금 안내',
      lines: lines,
      actions: ['naverReservation', 'phone', 'kakaoChannel']
    };
  }

  function buildLocationSection() {
    var s = data.store;
    var lines = [{ style: 'strong', text: '주소: ' + s.address }];
    (data.location.items || []).forEach(function (it) {
      lines.push({ style: 'item', text: it.label + ': ' + it.text });
    });
    return { id: 'location', title: '위치·오시는 길', lines: lines, actions: ['naverMap', 'kakaoMap', 'phone'] };
  }

  function buildFacilitiesSection() {
    var lines = (data.amenities || []).map(function (a) {
      return { style: 'item', text: a.label + ': ' + a.text };
    });
    lines.push({ style: 'small', text: data.source.note });
    return { id: 'facilities', title: '포장·편의시설 안내', lines: lines, actions: ['naverReservation', 'phone'] };
  }

  function buildCorkageSection() {
    return {
      id: 'corkage',
      title: '와인 콜키지 안내',
      lines: [
        { style: 'strong', text: '와인 콜키지 ' + data.corkage.price },
        data.corkage.note + ' 단체 모임·대관(' + data.reservation.groupSeats + ')과 함께 이용하시기 좋습니다.',
        { style: 'small', text: data.source.note }
      ],
      actions: ['naverReservation', 'phone']
    };
  }

  function buildReviewSection() {
    var r = data.store.rating;
    var rv = data.reviewEvent;
    return {
      id: 'review',
      title: '네이버 평점·리뷰 이벤트',
      lines: [
        { style: 'strong', text: '네이버 플레이스 별점 ' + Number(r.value).toFixed(2) + ' · 방문자 리뷰 ' + r.reviewCount + '건 (' + r.asOf + ' 기준)' },
        { style: 'item', text: '리뷰 이벤트: ' + rv.text },
        { style: 'small', text: rv.caution }
      ],
      actions: ['naverPlace', 'naverReservation']
    };
  }

  function buildContactSection() {
    var s = data.store;
    return {
      id: 'contact',
      title: '연락처·채널',
      lines: [
        { style: 'item', text: '매장 전화: ' + s.phone },
        { style: 'item', text: '네이버 안심번호: ' + s.naverPhone },
        { style: 'item', text: '카카오톡 채널: @donpremier' },
        { style: 'item', text: '인스타그램·틱톡: @donpremier88' }
      ],
      actions: ['phone', 'kakaoChannel', 'instagram']
    };
  }

  function buildAboutSection() {
    var s = data.store;
    var r = s.rating;
    return {
      id: 'about',
      title: '돈 프리미어 소개',
      lines: [
        s.tagline + ' — ' + s.since + ' · ' + s.specialty,
        { style: 'strong', text: '네이버 플레이스 별점 ' + Number(r.value).toFixed(2) + ' · 방문자 리뷰 ' + r.reviewCount + '건 (' + r.asOf + ' 기준)' },
        '마스코트 캐릭터는 \'돈프\'입니다.',
        { style: 'small', text: data.source.note }
      ],
      actions: ['naverReservation', 'naverMap']
    };
  }

  function buildFallbackSection() {
    return {
      id: 'fallback',
      title: null,
      lines: [data.ui.fallback],
      actions: ['phone', 'naverReservation', 'kakaoChannel']
    };
  }

  function buildGreetingSection(st) {
    return {
      id: 'greeting',
      title: null,
      lines: [
        data.ui.greeting,
        statusLine(st)
      ],
      actions: []
    };
  }

  function buildThanksSection() {
    return {
      id: 'thanks',
      title: null,
      lines: ['천천히 둘러보시고 다른 궁금한 점이 있으면 언제든 물어보세요. 돈 프리미어에서 기다리겠습니다!'],
      actions: ['naverReservation', 'phone']
    };
  }

  /* ---------------- 질문 분석 → 답변 섹션 목록 ---------------- */
  function analyze(rawText, now, st) {
    if (!data || data.__error) {
      return [{ id: 'error', title: null, lines: [data.ui.loadingError], actions: ['phone', 'naverReservation'] }];
    }

    var q = normalize(rawText);
    if (!q) return [];

    var todayStr = now.dateStr;

    var cand = {};
    cand.hours = scoreKeywords(q, KW.hours);
    cand.news = scoreKeywords(q, KW.news, function (k) { return k === '무료' && PLACE_TERM.test(q); });
    cand.reservation = scoreKeywords(q, KW.reservation);
    cand.rental = scoreKeywords(q, KW.rental);
    cand.location = scoreKeywords(q, KW.location);
    cand.facilities = scoreKeywords(q, KW.facilities);
    cand.corkage = scoreKeywords(q, KW.corkage);
    cand.review = scoreKeywords(q, KW.review);
    cand.contact = scoreKeywords(q, KW.contact);
    cand.about = scoreKeywords(q, KW.about, function (k) { return k === '소개' && q.indexOf('메뉴') !== -1; });
    cand.pasta = scoreKeywords(q, KW.pasta);
    cand.beer = scoreKeywords(q, KW.beer);
    cand.katsu = scoreKeywords(q, KW.katsu);
    cand.kids = q.indexOf('의자') !== -1 ? 0 : scoreKeywords(q, KW.kids);
    cand.spicy = scoreKeywords(q, KW.spicy);
    cand.recommend = scoreKeywords(q, KW.recommend);
    if (q.indexOf('대표') !== -1 && (q.indexOf('메뉴') !== -1 || q === '대표')) cand.recommend += 2;

    var items = findMenuItems(q);
    var hasItem = items.length > 0;

    // 중복·노이즈 억제 규칙
    if (cand.reservation > 0 && cand.contact > 0 && !CONTACT_KEEP.test(q)) cand.contact = 0;
    if (cand.reservation > 0 && cand.news > 0 && !NEWS_STRONG.test(q)) cand.news = 0;
    if (cand.review > 0 && cand.news > 0 && !NEWS_STRONG.test(q)) cand.news = 0;
    if (cand.location > 0 && cand.facilities > 0) {
      if (cand.location > cand.facilities) cand.facilities = 0;
      else cand.location = 0;
    }
    if (hasItem) {
      cand.katsu = 0; cand.pasta = 0; cand.beer = 0; cand.kids = 0; cand.recommend = 0; cand.spicy = 0;
    }
    if (cand.kids > 0) {
      cand.recommend = 0; cand.katsu = 0; cand.pasta = 0; cand.beer = 0;
    }
    if (cand.spicy > 0) cand.recommend = 0;
    if (cand.recommend > 0) {
      cand.katsu = 0; cand.pasta = 0; cand.beer = 0;
    }

    var specificMenu = hasItem || cand.katsu > 0 || cand.pasta > 0 || cand.beer > 0 ||
      cand.kids > 0 || cand.spicy > 0 || cand.recommend > 0;
    var otherMatched = cand.hours > 0 || cand.news > 0 || cand.reservation > 0 || cand.location > 0 ||
      cand.facilities > 0 || cand.corkage > 0 || cand.review > 0 || cand.contact > 0 || cand.about > 0 ||
      cand.rental > 0;
    var explicitMenu = hasKeyword(q, EXPLICIT_MENU);
    var softMenu = hasKeyword(q, KW.softMenu);
    var fullMenu = !specificMenu && (explicitMenu || (softMenu && !otherMatched));

    var sections = [];
    if (cand.hours > 0) sections.push(buildHoursSection(st));
    if (cand.news > 0) sections.push(buildNewsSection(todayStr));
    if (cand.rental > 0) sections.push(buildRentalSection());
    if (cand.reservation > 0 && cand.rental === 0) sections.push(buildReservationSection());
    if (cand.location > 0) sections.push(buildLocationSection());
    if (cand.facilities > 0) sections.push(buildFacilitiesSection());
    if (cand.corkage > 0) sections.push(buildCorkageSection());
    if (cand.review > 0) sections.push(buildReviewSection());
    if (cand.contact > 0) sections.push(buildContactSection());
    if (cand.about > 0) sections.push(buildAboutSection());

    if (hasItem) sections.push(buildItemSection(items, todayStr));
    if (cand.katsu > 0) sections.push(buildKatsuSection());
    if (cand.pasta > 0) sections.push(buildPastaSection());
    if (cand.beer > 0) sections.push(buildBeerSection(q, todayStr));
    if (cand.kids > 0) sections.push(buildKidsSection());
    if (cand.spicy > 0) sections.push(buildSpicySection());
    if (cand.recommend > 0) sections.push(buildRecommendSection());
    if (fullMenu) sections.push(buildFullMenuSection());

    if (sections.length) return sections;

    // 인사·감사 인식
    if (/^(안녕|하이|헬로|반가|ㅎㅇ|안뇽|하잉|hello|hi|hey)/.test(q) || q === '반가워요' || q === '반갑습니다') {
      return [buildGreetingSection(st)];
    }
    if (/고마|감사|땡큐|thank/.test(q)) {
      return [buildThanksSection()];
    }
    return [buildFallbackSection()];
  }

  /* ---------------- 렌더링 ---------------- */
  function scrollToBottom() {
    if (!elCache.messages) return;
    requestAnimationFrame(function () {
      elCache.messages.scrollTop = elCache.messages.scrollHeight;
    });
  }

  function addUserMessage(text) {
    var row = el('div', 'dp-msg-row user');
    row.appendChild(el('div', 'dp-bubble', text));
    elCache.messages.appendChild(row);
    scrollToBottom();
  }

  function addBotSection(sec) {
    var row = el('div', 'dp-msg-row bot');
    var av = el('span', 'dp-msg-avatar');
    av.innerHTML = AVATAR_HTML;
    var bubble = el('div', 'dp-bubble');

    if (sec.title) bubble.appendChild(el('strong', 'dp-bubble-title', sec.title));

    (sec.lines || []).forEach(function (line) {
      if (typeof line === 'string') {
        bubble.appendChild(el('p', 'dp-line', line));
        return;
      }
      if (line.style === 'status') {
        var stLine = el('p', 'dp-line status');
        var dot = el('span', 'dp-chat-dot');
        dot.setAttribute('data-tone', line.tone || 'closed');
        stLine.appendChild(dot);
        var txt = el('span', 'dp-status-text');
        txt.appendChild(el('strong', null, line.text));
        if (line.detail) txt.appendChild(document.createTextNode(' — ' + line.detail));
        stLine.appendChild(txt);
        bubble.appendChild(stLine);
        return;
      }
      bubble.appendChild(el('p', 'dp-line' + (line.style ? ' ' + line.style : ''), line.text));
    });

    if (sec.actions && sec.actions.length) {
      var actionsEl = el('div', 'dp-actions');
      var seen = {};
      sec.actions.slice(0, 4).forEach(function (key) {
        var link = data.links && data.links[key];
        if (!link || !link.url || seen[link.url]) return;
        seen[link.url] = true;
        var a = document.createElement('a');
        a.className = 'dp-action' + (link.primary ? ' primary' : '');
        a.href = link.url;
        a.textContent = link.label;
        if (link.url.indexOf('http') === 0) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
        actionsEl.appendChild(a);
      });
      if (actionsEl.childNodes.length) bubble.appendChild(actionsEl);
    }

    row.appendChild(av);
    row.appendChild(bubble);
    elCache.messages.appendChild(row);
    scrollToBottom();
  }

  function addTyping() {
    var row = el('div', 'dp-msg-row bot');
    var av = el('span', 'dp-msg-avatar');
    av.innerHTML = AVATAR_HTML;
    var bubble = el('div', 'dp-bubble');
    bubble.setAttribute('aria-label', '답변 준비 중');
    var typing = el('span', 'dp-typing');
    typing.appendChild(el('i'));
    typing.appendChild(el('i'));
    typing.appendChild(el('i'));
    bubble.appendChild(typing);
    row.appendChild(av);
    row.appendChild(bubble);
    elCache.messages.appendChild(row);
    scrollToBottom();
    return row;
  }

  function handleUserText(rawText) {
    var text = String(rawText == null ? '' : rawText).trim();
    if (!text) return;
    addUserMessage(text);
    queue = queue.then(function () {
      return new Promise(function (resolve) {
        var typingRow = addTyping();
        setTimeout(function () {
          if (typingRow.parentNode) typingRow.parentNode.removeChild(typingRow);
          try {
            var now = getKstNow();
            var st = getStatus(now);
            updateStatusUI(st);
            var sections = analyze(text, now, st);
            sections.forEach(addBotSection);
          } catch (e) {
            if (data && !data.__error) {
              addBotSection(buildFallbackSection());
            }
          }
          resolve();
        }, 240);
      });
    });
  }

  /* ---------------- 상태 UI ---------------- */
  function updateStatusUI(st) {
    if (!elCache.fabDot) return;
    var status = st;
    if (!status) {
      if (!data || data.__error || !data.hours) return;
      status = getStatus(getKstNow());
    }
    [elCache.fabDot, elCache.fabSubDot, elCache.headerDot].forEach(function (d) {
      if (d) d.setAttribute('data-tone', status.tone);
    });
    if (elCache.fabStatus) elCache.fabStatus.textContent = status.label;
    if (elCache.headerStatus) elCache.headerStatus.textContent = status.label;
  }

  /* ---------------- 패널 열기/닫기 ---------------- */
  function openPanel() {
    elCache.panel.hidden = false;
    elCache.fab.setAttribute('aria-expanded', 'true');
    if (!greeted && data && !data.__error) {
      greeted = true;
      var now = getKstNow();
      var st = getStatus(now);
      updateStatusUI(st);
      addBotSection(buildGreetingSection(st));
    } else if (!greeted && data && data.__error) {
      greeted = true;
      addBotSection(analyze('', getKstNow(), null)[0]);
    }
    scrollToBottom();
    if (window.matchMedia && window.matchMedia('(min-width: 700px)').matches) {
      setTimeout(function () { try { elCache.input.focus(); } catch (e) {} }, 60);
    }
  }

  function closePanel() {
    elCache.panel.hidden = true;
    elCache.fab.setAttribute('aria-expanded', 'false');
    try { elCache.fab.focus({ preventScroll: true }); } catch (e) { elCache.fab.focus(); }
  }

  /* ---------------- 초기화 ---------------- */
  function start(json) {
    data = json || ERROR_DATA;
    if (data.__error) data = ERROR_DATA;

    var root = el('div', 'dp-chat-root');
    root.id = 'donpremierChatbot';
    root.innerHTML = SKELETON;
    document.body.appendChild(root);

    elCache.root = root;
    elCache.fab = root.querySelector('#dpChatFab');
    elCache.fabDot = root.querySelector('#dpFabDot');
    elCache.fabSubDot = root.querySelector('#dpFabSubDot');
    elCache.fabStatus = root.querySelector('#dpFabStatus');
    elCache.fabTitle = root.querySelector('#dpFabTitle');
    elCache.panel = root.querySelector('#dpChatPanel');
    elCache.headerDot = root.querySelector('#dpHeaderDot');
    elCache.headerStatus = root.querySelector('#dpHeaderStatus');
    elCache.close = root.querySelector('#dpChatClose');
    elCache.messages = root.querySelector('#dpChatMessages');
    elCache.quick = root.querySelector('#dpChatQuick');
    elCache.form = root.querySelector('#dpChatForm');
    elCache.input = root.querySelector('#dpChatInput');

    if (data.ui && data.ui.launcherTitle) elCache.fabTitle.textContent = data.ui.launcherTitle;
    if (data.ui && data.ui.launcherLabel) elCache.fab.setAttribute('aria-label', data.ui.launcherLabel);
    if (data.ui && data.ui.headerTitle) {
      var titleEl = root.querySelector('#dpChatTitle');
      if (titleEl) titleEl.textContent = data.ui.headerTitle;
    }
    if (data.ui && data.ui.inputPlaceholder) elCache.input.setAttribute('placeholder', data.ui.inputPlaceholder);
    if (data.ui && data.ui.inputAria) elCache.input.setAttribute('aria-label', data.ui.inputAria);
    if (data.ui && data.ui.closeLabel) elCache.close.setAttribute('aria-label', data.ui.closeLabel);

    // 빠른 질문 칩
    (data.chips || []).forEach(function (chip) {
      var btn = el('button', 'dp-chip', chip.label);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        handleUserText(chip.query || chip.label);
      });
      elCache.quick.appendChild(btn);
    });
    if (!(data.chips || []).length) elCache.quick.hidden = true;

    elCache.fab.addEventListener('click', function () {
      if (elCache.panel.hidden) openPanel();
      else closePanel();
    });
    elCache.close.addEventListener('click', closePanel);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !elCache.panel.hidden) closePanel();
    });

    // 한글 IME 조합 중 중복 전송 방지
    elCache.input.addEventListener('compositionstart', function () { composing = true; });
    elCache.input.addEventListener('compositionend', function () { composing = false; });
    elCache.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.isComposing || composing || e.keyCode === 229)) {
        return;
      }
    });
    elCache.form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (composing) return;
      var text = elCache.input.value.trim();
      if (!text) return;
      elCache.input.value = '';
      handleUserText(text);
    });

    updateStatusUI();
    setInterval(function () {
      if (data && data.hours) updateStatusUI();
    }, 60000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && data && data.hours) updateStatusUI();
    });
  }

  function boot() {
    if (!document.body) return;
    if (document.getElementById('donpremierChatbot')) return;
    fetch(DATA_URL, { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) { start(json); })
      .catch(function () { start(ERROR_DATA); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
