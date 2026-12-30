/**
 * tests/rules.test.js — Automatski testovi iPREF pravila i rubnih slučajeva
 * Pokretanje: node tests/rules.test.js (bez ikakvih spoljnih zavisnosti)
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Rules = require('../shared/rules.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.stack || err.message}`);
  }
}

function card(suit, rank) {
  return { id: `${suit}_${rank}`, suit, rank, value: Rules.RANK_VAL[rank] };
}

function makeMatch(overrides = {}) {
  return {
    startingBula: 100,
    refePerPlayer: 2,
    handNumber: 1,
    dealer: 0,
    bule: [100, 100, 100],
    supe: [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0]
    ],
    refeTotalWritten: [0, 0, 0],
    refeOpen: [0, 0, 0],
    history: [],
    over: false,
    ...overrides
  };
}

console.log('\n=== Srpski Preferans (iPREF) — Testovi pravila i rubnih slučajeva ===\n');

// ---------------------------------------------------------------------------
// 1. REFE (< 0 vs >= 0 i limit po igraču)
// ---------------------------------------------------------------------------
test('Refe se NE upisuje dok je bilo koja bula < 0', () => {
  assert.equal(Rules.canWriteRefe([-2, 40, 20]), false);
  assert.equal(Rules.canWriteRefe([10, 0, -4]), false);
  const m = makeMatch({ bule: [-2, 10, 20] });
  const res = Rules.tryWriteRefeAll(m);
  assert.equal(res.written, false);
  assert.deepEqual(m.refeOpen, [0, 0, 0]);
  assert.deepEqual(m.refeTotalWritten, [0, 0, 0]);
});

test('Refe SE upisuje kad su sve bule >= 0 (nula ne smeta) i poštuje refePerPlayer limit', () => {
  assert.equal(Rules.canWriteRefe([0, 0, 12]), true);
  const m = makeMatch({ bule: [0, 10, 20], refePerPlayer: 2 });
  assert.equal(Rules.tryWriteRefeAll(m).written, true);
  assert.deepEqual(m.refeOpen, [1, 1, 1]);
  assert.deepEqual(m.refeTotalWritten, [1, 1, 1]);

  // Jedan igrač odigra refe (refeOpen pada na 0, ali refeTotalWritten ostaje 1)
  m.refeOpen[0] = 0;
  assert.equal(Rules.tryWriteRefeAll(m).written, true);
  assert.deepEqual(m.refeOpen, [1, 2, 2]);
  assert.deepEqual(m.refeTotalWritten, [2, 2, 2]);

  // Treći pokušaj: svi potrošili limit od 2 (iako je igrač 0 odigrao jedan)
  const res3 = Rules.tryWriteRefeAll(m);
  assert.equal(res3.written, false);
  assert.deepEqual(m.refeTotalWritten, [2, 2, 2]);
});

// ---------------------------------------------------------------------------
// 2. IGRA-PIK, PIK SA TALONOM BEZ REFEA, LICITACIJA I IGRA_SUIT
// ---------------------------------------------------------------------------
test('Igra-pik zabranjuje kontru, a Pik sa talonom bez refea zabranjuje Zovem i Sam', () => {
  assert.equal(Rules.isIgraPik('PIK', true), true);
  assert.equal(Rules.canGiveKontra('PIK', true), false);
  assert.equal(Rules.canGiveKontra('KARO', true), true);
  assert.equal(Rules.canGiveKontra('PIK', false), true);

  assert.equal(Rules.isUnrefedPikTalon('PIK', false, false), true);
  assert.equal(Rules.isUnrefedPikTalon('PIK', false, true), false); // na refeu se igra normalno
  assert.equal(Rules.isUnrefedPikTalon('PIK', true, false), false); // igra-pik nije sa talonom

  assert.equal(Rules.canUseZovem(true), false);
  assert.equal(Rules.canUseZovem(false), true);
  assert.equal(Rules.canUseSamLabel('PIK', true), false); // bez "Sam" na običnom piku bez refea
  assert.equal(Rules.canUseSamLabel('BETL', false), false); // bez "Sam" u betlu
  assert.equal(Rules.canUseSamLabel('PIK', false), true); // na refeu ili igra-pik može Sam
});

test('Prioritet licitacije (prednost nikad ne podiže, tačno +1 bez prednosti) i IGRA_SUIT bez Slabija na Pik', () => {
  const h = { forehand: 1, prijavaMode: false, currentBid: 2, highestBidder: 2 };
  // Forehand (1) ima prednost nad middle (2): može Moje (HOLD), NE može podići
  assert.equal(Rules.canHold(h, 1), true);
  assert.equal(Rules.canRaiseRegular(h, 1), false);
  // Dealer (0) nema prednost nad middle (2): ne može HOLD, može podići na 3
  assert.equal(Rules.canHold(h, 0), false);
  assert.equal(Rules.canRaiseRegular(h, 0), true);
  assert.equal(Rules.nextRegularBidValue(h), 3);

  // IGRA_SUIT: na PIK se ne može reći Slabija (iPREF od. 6)
  const availAfterPik = Rules.getAvailableIgraSuits({ prijavaBestSuit: 'PIK' });
  assert.equal(availAfterPik.canSayWeak, false);
  assert.deepEqual(availAfterPik.suits, ['KARO', 'HERC', 'TREF']);

  const availAfterKaro = Rules.getAvailableIgraSuits({ prijavaBestSuit: 'KARO' });
  assert.equal(availAfterKaro.canSayWeak, true);
  assert.deepEqual(availAfterKaro.suits, ['HERC', 'TREF']);
});

// ---------------------------------------------------------------------------
// 3. KONTRA / REKONTRA, BETL PAD, RANI KRAJ, CAP BULA NA 0 I REZULTAT
// ---------------------------------------------------------------------------
test('Formula v = contractVal * 2 * kontra * refe i obračun Kontre/Rekontre sa ranim krajem', () => {
  assert.equal(Rules.getHandV(4, 1, 1), 8);   // Herc
  assert.equal(Rules.getHandV(4, 2, 1), 16);  // Herc kontra
  assert.equal(Rules.getHandV(4, 4, 1), 32);  // Herc rekontra
  assert.equal(Rules.getHandV(5, 2, 2), 40);  // Tref kontra na refeu

  // Rani kraj: 5 štihova odbrane zaustavlja adutsku igru
  const early5 = Rules.checkEarlyHandEnd('HERC', 0, [0, 1, 2], [2, 3, 2], 7);
  assert.equal(early5.ended, true);
  const notEarly4 = Rules.checkEarlyHandEnd('HERC', 0, [0, 1, 2], [3, 2, 2], 7);
  assert.equal(notEarly4.ended, false);

  // Rani kraj: 1 štih odigravača zaustavlja Betl
  const betlEarly = Rules.checkEarlyHandEnd('BETL', 0, [0, 1, 2], [1, 2, 0], 3);
  assert.equal(betlEarly.ended, true);

  // Obračun rekontre gde odigravač pada na 5 štihova odbrane: sve supe piše kontraGiver
  const m = makeMatch({ bule: [100, 100, 100] });
  const h = {
    declarer: 0,
    gameType: 'KARO',
    contractValue: 3,
    isHandGame: false,
    isRefeHand: false,
    kontraFactor: 4, // rekontra
    kontraGiver: 2,
    inviter: null,
    activePlayers: [0, 1, 2],
    tricksWon: [2, 2, 3] // odbrana stigla do 5 (rani kraj)
  };
  const s = Rules.scorePlayedHand(m, h);
  assert.equal(s.rawV, 24); // 3 * 2 * 4 * 1
  assert.equal(s.declPassed, false);
  assert.deepEqual(m.bule, [124, 100, 100]);
  assert.equal(m.supe[2][0], 120); // 5 * 24 sve piše kontraGiver (2)
  assert.equal(m.supe[1][0], 0);
});

test('Pad na Betlu: 60 / 70 × refe, i na Kontru/Rekontru davalac kontre piše za oba pratioca', () => {
  // Običan betl bez kontre, bez refea
  const m1 = makeMatch();
  Rules.scorePlayedHand(m1, {
    declarer: 0, gameType: 'BETL', contractValue: 6, isHandGame: false, isRefeHand: false,
    kontraFactor: 1, kontraGiver: null, inviter: null, activePlayers: [0, 1, 2], tricksWon: [1, 0, 0]
  });
  assert.deepEqual(m1.bule, [112, 100, 100]);
  assert.equal(m1.supe[1][0], 60);
  assert.equal(m1.supe[2][0], 60);

  // Igra-betl na refeu bez kontre
  const m2 = makeMatch({ refeOpen: [1, 0, 0] });
  Rules.scorePlayedHand(m2, {
    declarer: 0, gameType: 'BETL', contractValue: 7, isHandGame: true, isRefeHand: true,
    kontraFactor: 1, kontraGiver: null, inviter: null, activePlayers: [0, 1, 2], tricksWon: [1, 0, 0]
  });
  assert.deepEqual(m2.bule, [128, 100, 100]); // 7*2*1*2 = 28
  assert.equal(m2.refeOpen[0], 0);
  assert.equal(m2.supe[1][0], 140); // 70 * 2
  assert.equal(m2.supe[2][0], 140);

  // Običan betl sa kontrom (×2) na refeu (×2): davalac kontre piše 60 * 2 (refe) * 2 (oba) * 2 (kontra) = 480
  const m3 = makeMatch({ refeOpen: [1, 0, 0] });
  Rules.scorePlayedHand(m3, {
    declarer: 0, gameType: 'BETL', contractValue: 6, isHandGame: false, isRefeHand: true,
    kontraFactor: 2, kontraGiver: 1, inviter: null, activePlayers: [0, 1, 2], tricksWon: [1, 0, 0]
  });
  assert.deepEqual(m3.bule, [148, 100, 100]); // 6*2*2*2 = 48
  assert.equal(m3.supe[1][0], 480);
  assert.equal(m3.supe[2][0], 0);
});

test('Cap zbira bula na 0 ograničava i smanjenje bule i supe, BEZ duplog brojanja padova pratilaca', () => {
  // Slučaj A: bez padova pratilaca — zbir bula = 6, odigravač prolazi Tref (v = 10) sa 3 štiha odbrane
  const mA = makeMatch({ bule: [2, 2, 2] });
  const resA = Rules.scorePlayedHand(mA, {
    declarer: 0, gameType: 'TREF', contractValue: 5, isHandGame: false, isRefeHand: false,
    kontraFactor: 1, kontraGiver: null, inviter: null, activePlayers: [0, 1, 2], tricksWon: [7, 2, 1]
  });
  // Oba pratioca zajedno 3 (<4), ali igrač 1 ima 2 (prolazi), igrač 2 ima 1 (pada! +10).
  // Provera: posle pada igrača 2 (+10), zbir bula je 2+2+12 = 16 >= 10, pa odigravač dobija punih -10!
  assert.deepEqual(resA.fallenDefenders, [2]);
  assert.equal(resA.capInfo.appliedReduction, 10);
  assert.equal(resA.capInfo.isCapped, false);
  assert.deepEqual(mA.bule, [-8, 2, 12]); // zbir = 6
  assert.equal(mA.supe[1][0], 20);
  assert.equal(mA.supe[2][0], 10);

  // Slučaj B: bez padova pratilaca — zbir bula = 6, odigravač prolazi Tref (v = 10), odbrana 2+2 (niko ne pada)
  const mB = makeMatch({ bule: [2, 2, 2] });
  const resB = Rules.scorePlayedHand(mB, {
    declarer: 0, gameType: 'TREF', contractValue: 5, isHandGame: false, isRefeHand: false,
    kontraFactor: 1, kontraGiver: null, inviter: null, activePlayers: [0, 1, 2], tricksWon: [6, 2, 2]
  });
  assert.deepEqual(resB.fallenDefenders, []);
  assert.equal(resB.capInfo.isCapped, true);
  assert.equal(resB.capInfo.appliedReduction, 6);
  assert.deepEqual(mB.bule, [-4, 2, 2]); // zbir tačno 0!
  assert.equal(resB.bulaSum, 0);
  assert.equal(resB.matchOver, true);
  // Supe te ruke koriste ograničeni iznos (6 umesto 10)!
  assert.equal(mB.supe[1][0], 12); // 2 * 6
  assert.equal(mB.supe[2][0], 12); // 2 * 6
});

test('Tačna iPREF formula rezultata: 10 * bule + supe_primljene - supe_date i razrešavanje jednakosti', () => {
  const m = makeMatch({
    bule: [-10, 4, 6], // zbir = 0
    supe: [
      [0, 40, 20], // P0 dao 40 na P1 i 20 na P2 (ukupno dao 60)
      [30, 0, 10], // P1 dao 30 na P0 i 10 na P2 (ukupno dao 40)
      [10, 50, 0]  // P2 dao 10 na P0 i 50 na P1 (ukupno dao 60)
    ]
  });
  const R = Rules.computeIprefResults(m);
  // P0: primljene (30+10=40) - date (40+20=60) + 10*(-10) = -120
  // P1: primljene (40+50=90) - date (30+10=40) + 10*(4) = +90
  // P2: primljene (20+10=30) - date (10+50=60) + 10*(6) = +30
  assert.deepEqual(R, [-120, 90, 30]);
  assert.equal(R[0] + R[1] + R[2], 0); // kad je zbir bula 0, zbir rezultata je uvek tačno 0!
  assert.deepEqual(Rules.rankPlayersIpref(m, R), [0, 2, 1]);

  // Tie-break: isti rezultat i iste bule -> bolji je ko je drugom upisao više supa
  const mTie = makeMatch({
    bule: [0, 0, 0],
    supe: [
      [0, 20, 0],
      [10, 0, 10],
      [10, 0, 0]
    ]
  });
  const rTie = Rules.computeIprefResults(mTie);
  // R[0] = (10+10) - 20 = 0, R[1] = 20 - (10+10) = 0, R[2] = 10 - 10 = 0 (sva trojica 0 -> totalSupeGiven: P0=20, P1=20, P2=10 -> P0 pre P1 po sedištu)
  assert.deepEqual(rTie, [0, 0, 0]);
  assert.deepEqual(Rules.rankPlayersIpref(mTie, rTie), [0, 1, 2]);
});

// ---------------------------------------------------------------------------
// 4. PONUDA I ODLAZAK U BULU
// ---------------------------------------------------------------------------
test('Ponuda (ALL, NO_FALL, TRICKS): tačni odgovarači, raspodela štihova i otvorene karte', () => {
  // ALL: uvek oba aktivna pratioca (i posle kontre)
  assert.deepEqual(Rules.getOfferRespondents('ALL', 0, [0, 1, 2], 1, null), [1, 2]);
  // NO_FALL sa kontrom: samo kontraGiver
  assert.deepEqual(Rules.getOfferRespondents('NO_FALL', 0, [0, 1, 2], 2, null), [2]);
  // TRICKS sa zovem: samo inviter
  assert.deepEqual(Rules.getOfferRespondents('TRICKS', 0, [0, 1, 2], null, 1), [1]);

  // Primena prihvaćene ponude TRICKS (4 štiha za inviter=2)
  const hTr = { declarer: 0, inviter: 2, activePlayers: [0, 1, 2], tricksWon: [4, 0, 2] };
  Rules.applyAcceptedOfferTricks(hTr, { type: 'TRICKS', targetTricks: 4 });
  assert.deepEqual(hTr.tricksWon, [6, 0, 4]);

  // Otvorene karte: Betl NO_FALL — odigravač ima 7♠ i 7♦, odbrana ima A♠, K♠, Q♦, J♦ -> bezbedan (true!)
  const safeBetl = {
    gameType: 'BETL',
    declarer: 0,
    activePlayers: [0, 1, 2],
    offer: { type: 'NO_FALL', openCards: true },
    hands: [
      [card('PIK', '7'), card('KARO', '7')],
      [card('PIK', 'A'), card('KARO', 'Q')],
      [card('PIK', 'K'), card('KARO', 'J')]
    ]
  };
  assert.equal(Rules.evaluateOpenCardsOffer(safeBetl), true);

  // Otvorene karte: Betl NO_FALL — odigravač ima A♠, odbrana ima 7♠ -> NIJE bezbedan (false!)
  const unsafeBetl = {
    gameType: 'BETL',
    declarer: 0,
    activePlayers: [0, 1, 2],
    offer: { type: 'NO_FALL', openCards: true },
    hands: [
      [card('PIK', 'A'), card('KARO', '7')],
      [card('PIK', '7'), card('KARO', 'Q')],
      [card('PIK', 'K'), card('KARO', 'J')]
    ]
  };
  assert.equal(Rules.evaluateOpenCardsOffer(unsafeBetl), false);

  // Otvorene karte: Adut ALL — odigravač ima A♠, K♠ (adut PIK), odbrana ima 7♠, 8♦ -> nosi sve (true!)
  const safeAll = {
    gameType: 'PIK',
    declarer: 0,
    activePlayers: [0, 1, 2],
    currentTrick: [],
    offer: { type: 'ALL', openCards: true },
    hands: [
      [card('PIK', 'A'), card('PIK', 'K')],
      [card('PIK', '7'), card('KARO', '8')],
      [card('HERC', '9'), card('TREF', '7')]
    ]
  };
  assert.equal(Rules.evaluateOpenCardsOffer(safeAll), true);

  // Otvorene karte: Adut ALL — odbrana ima veći adut A♠ nego odigravačev K♠ -> NE nosi sve (false!)
  const unsafeAll = {
    gameType: 'PIK',
    declarer: 0,
    activePlayers: [0, 1, 2],
    currentTrick: [],
    offer: { type: 'ALL', openCards: true },
    hands: [
      [card('PIK', 'K'), card('KARO', 'A')],
      [card('PIK', 'A'), card('KARO', '8')],
      [card('HERC', '9'), card('TREF', '7')]
    ]
  };
  assert.equal(Rules.evaluateOpenCardsOffer(unsafeAll), false);
});

test('Odlazak u bulu prebacuje bule i SVE supe ruke na drugog pratioca bez promene rezultata odigravača', () => {
  const m = makeMatch({ bule: [100, 100, 100] });
  const h = {
    declarer: 1,
    gameType: 'HERC',
    contractValue: 4,
    isHandGame: false,
    isRefeHand: false,
    kontraFactor: 1,
    kontraGiver: null,
    inviter: null,
    activePlayers: [0, 1, 2],
    tricksWon: [2, 7, 1] // P2 pao (1 štih, ukupno 3 < 4), P0 prošao (2 štiha)
  };
  const scored = Rules.scorePlayedHand(m, h);
  assert.deepEqual(scored.fallenDefenders, [2]);
  assert.ok(scored.odlazakEligible);
  assert.equal(scored.odlazakEligible.fallen, 2);
  assert.equal(scored.odlazakEligible.otherDef, 0);

  const declResBefore = Rules.computeIprefResults(m)[1];
  assert.equal(Rules.applyOdlazakUBulu(m, scored.odlazakEligible), true);
  // Idempotentno: drugi poziv ne sme ponovo prebaciti
  assert.equal(Rules.applyOdlazakUBulu(m, scored.odlazakEligible), false);

  assert.deepEqual(m.bule, [108, 92, 100]); // P0 preuzeo +8, P2 vraćeno na 100
  assert.equal(m.supe[0][1], 24); // sve supe (16 + 8) sada piše P0
  assert.equal(m.supe[2][1], 0);
  assert.equal(Rules.computeIprefResults(m)[1], declResBefore); // odigravač nepromenjen!
});

// ---------------------------------------------------------------------------
// 5. OPORAVAK PARTIJE POSLE RESTARTA (srpski_preferans_active_match)
// ---------------------------------------------------------------------------
test('Oporavak partije detektuje DONE summary, nezavršen pun štih i bot talon tajmer', () => {
  // 1) DONE ruka
  const pDone = {
    match: makeMatch(),
    hand: {
      phase: 'DONE',
      declarer: 0,
      hands: [[], [], []],
      currentTrick: [],
      activePlayers: [0, 1, 2],
      playedCardIds: ['PIK_A']
    },
    lastSummary: { title: 'Резултат руке', badge: 'ПРОЛАЗ', bodyHtml: '<p>OK</p>', btnLabel: 'Следећа рука', positive: true }
  };
  const nDone = Rules.normalizeLoadedMatchPayload(pDone);
  assert.equal(nDone.needsSummaryRestore, true);
  assert.equal(nDone.needsTrickResolve, false);
  assert.equal(nDone.hand.playedCardIds instanceof Set, true);
  assert.equal(nDone.hand.playedCardIds.has('PIK_A'), true);

  // 2) Pun štih zaustavljen usred trickResolving tajmera
  const pTrick = {
    match: makeMatch(),
    hand: {
      phase: 'PLAYING',
      declarer: 0,
      hands: [[], [], []],
      activePlayers: [0, 1, 2],
      currentTrick: [
        { player: 0, card: card('PIK', 'A') },
        { player: 1, card: card('PIK', '7') },
        { player: 2, card: card('PIK', '8') }
      ],
      trickResolving: true
    }
  };
  const nTrick = Rules.normalizeLoadedMatchPayload(pTrick);
  assert.equal(nTrick.needsTrickResolve, true);
  assert.equal(nTrick.hand.trickResolving, false);

  // 3) Bot talon reveal
  const pTalon = {
    match: makeMatch(),
    hand: { phase: 'TALON_REVEAL', declarer: 1, hands: [[], [], []], activePlayers: [], currentTrick: [] }
  };
  assert.equal(Rules.normalizeLoadedMatchPayload(pTalon).needsBotTalonTimer, true);

  // 4) Oštećen payload vraća null
  assert.equal(Rules.normalizeLoadedMatchPayload({ match: null, hand: null }), null);
});

// ---------------------------------------------------------------------------
// 6. SINHRONIZACIJA BOTOVA I SAVETNIKA (iPREF Dodatak)
// ---------------------------------------------------------------------------
test('getPartnerBidSuit prepoznaje i val polje i tekstualnu istoriju (2..5)', () => {
  const histWithVal = [
    { player: 1, text: '2', type: 'bid', val: 2 },
    { player: 2, text: '3', type: 'bid', val: 3 },
    { player: 1, text: 'Моје (3)', type: 'hold', val: 3 }
  ];
  assert.equal(Rules.getPartnerBidSuit(histWithVal, 1, 'HERC'), 'KARO');
  assert.equal(Rules.getPartnerBidSuit(histWithVal, 1, 'KARO'), null); // ako je ista kao adut -> null

  // Stariji zapis bez val polja (fallback parsiranje teksta)
  const legacyHist = [{ player: 2, text: 'Моје (5)', type: 'hold' }];
  assert.equal(Rules.getPartnerBidSuit(legacyHist, 2, null), 'TREF');
});

test('Istinita licitacija (A-J-x / K-Q-x prolazi; A-10-9 / K-J-x ne prolazi) i rezoni praćenja', () => {
  assert.equal(Rules.hasTruthfulSuitStrength([card('HERC', 'A'), card('HERC', 'J'), card('HERC', '7')], 'HERC'), true);
  assert.equal(Rules.hasTruthfulSuitStrength([card('HERC', 'K'), card('HERC', 'Q'), card('HERC', '8')], 'HERC'), true);
  assert.equal(Rules.hasTruthfulSuitStrength([card('HERC', 'A'), card('HERC', '10'), card('HERC', '9')], 'HERC'), false);
  assert.equal(Rules.hasTruthfulSuitStrength([card('HERC', 'K'), card('HERC', 'J'), card('HERC', '9')], 'HERC'), false);
  assert.equal(Rules.hasTruthfulSuitStrength([
    card('PIK', 'A'), card('PIK', '7'), card('PIK', '8'), card('PIK', '9'), card('PIK', '10')
  ], 'PIK'), true);

  // Bez ijednog aduta u adutskoj igri: 1 kec NIJE dovoljan, 2 kratka keca JESU dovoljna
  const noTrumpOneAce = [
    card('KARO', 'A'), card('KARO', 'K'), card('KARO', '7'),
    card('HERC', 'K'), card('HERC', '8'), card('HERC', '7'),
    card('TREF', 'Q'), card('TREF', 'J'), card('TREF', '8'), card('TREF', '7')
  ];
  const r1 = Rules.evaluateFollowRezoni(noTrumpOneAce, 'PIK', 1, false, { declarer: 0, isHandGame: true, originalTalon: [] });
  assert.equal(r1.hasValidRezon, false);

  const noTrumpTwoAces = [
    card('KARO', 'A'), card('KARO', '7'), card('KARO', '8'),
    card('HERC', 'A'), card('HERC', '8'), card('HERC', '7'),
    card('TREF', 'Q'), card('TREF', 'J'), card('TREF', '8'), card('TREF', '7')
  ];
  const r2 = Rules.evaluateFollowRezoni(noTrumpTwoAces, 'PIK', 1, false, { declarer: 0, isHandGame: true, originalTalon: [] });
  assert.equal(r2.hasValidRezon, true);
});

// ---------------------------------------------------------------------------
// 7. INTEGRITET index.html (validna JS sintaksa + očuvanost ključnih funkcija)
// ---------------------------------------------------------------------------
test('index.html učitava ./shared/rules.js, ima ispravnu JS sintaksu i čuva postojeće funkcije', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('<script src="./shared/rules.js"></script>'), 'Nedostaje ./shared/rules.js script tag');

  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1, 'Nije pronađen glavni inline <script> blok');
  const mainScript = scripts[scripts.length - 1][1];
  // Sintaksna provera kroz vm.Script (ne izvršava kod, samo parsira)
  assert.doesNotThrow(() => new vm.Script(mainScript), 'JS sintaksna greška u index.html');

  const requiredFns = [
    'initMatch', 'startNewHand', 'handleBidAction', 'handleIgraSuitChoice',
    'handleFollowStatement', 'handleKontraRoundAction', 'triggerKontra',
    'handleRekontraDecision', 'handleUnrefedPikNoKontra', 'playCard', 'resolveTrick',
    'startHumanOffer', 'handleOfferResponse', 'applyBulaPassWithCap',
    'finishHandNoPlay', 'finishHandAndScore', 'executeOdlazakUBulu',
    'hasTruthfulSuitStrength', 'hasTruthfulBetlShape', 'hasTruthfulSansShape',
    'computeBotBidPlan', 'mcSimulateAsDefender', 'evaluateFollowRezoni',
    'botPlayCard', 'getBeginnerAdvice', 'saveActiveMatchState', 'loadActiveMatchState',
    'applyLanguageToDOM', 'setLanguage'
  ];
  for (const fn of requiredFns) {
    assert.ok(mainScript.includes(`function ${fn}(`), `Nedostaje funkcija ${fn} u index.html`);
  }
});

test('Faza 1: PWA fajlovi (manifest.json, ikonice, sw.js), težina botova, solo Undo i prečice', () => {
  const root = path.join(__dirname, '..');
  const manifestRaw = fs.readFileSync(path.join(root, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.display, 'standalone');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const ic of manifest.icons) {
    const iconPath = path.join(root, ic.src.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(iconPath), `Nedostaje PWA ikonica: ${ic.src}`);
  }

  const swSrc = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(swSrc), 'JS sintaksna greška u sw.js');
  assert.ok(swSrc.includes('./shared/rules.js'), 'sw.js mora keširati ./shared/rules.js');

  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('href="./manifest.json"'), 'index.html mora linkovati manifest.json');
  assert.ok(html.includes("register('./sw.js')"), 'index.html mora registrovati sw.js');
  assert.ok(html.includes('id="cfg-bot-difficulty"'), 'Nedostaje selektor težine botova');
  assert.ok(html.includes('id="btn-undo-move"'), 'Nedostaje dugme za solo Undo');
  assert.ok(html.includes('function performSoloUndo('), 'Nedostaje performSoloUndo');
  assert.ok(html.includes('function getBotDifficultyProfile('), 'Nedostaje getBotDifficultyProfile');
  assert.ok(html.includes("ev.key === 'Escape'"), 'Nedostaje Esc prečica');
});

test('Savetnik za ruku sa istinitom bojom (A-K-J♣) koristi mcSmartDiscard i ne daje pogrešno objašnjenje o 3 karte', () => {
  const handWithAKJ = [
    card('PIK', '7'), card('PIK', 'K'),
    card('KARO', '8'), card('KARO', '9'), card('KARO', 'Q'),
    card('TREF', 'J'), card('TREF', 'K'), card('TREF', 'A'),
    card('HERC', '10'), card('HERC', 'A')
  ];
  assert.equal(Rules.hasTruthfulSuitStrength(handWithAKJ, 'TREF'), true);
  assert.equal(Rules.hasTruthfulSansShape(handWithAKJ), true);
  assert.equal(Rules.hasTruthfulSuitStrength(handWithAKJ, 'KARO'), false);

  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('h0 = mcSmartDiscard(h12, gameId);'), 'mcSimulateAsDeclarer treba da koristi mcSmartDiscard');
  assert.ok(html.includes('else if (best.truthful && best.winProb >= 52)'), 'Nedostaje grana za istinitu boju koju je licitacija prešla');
  assert.ok(html.includes('else if (best.truthful)'), 'Nedostaje grana za istinitu ali rizičnu/preslabu ruku');
});

// ---------------------------------------------------------------------------
// 8. PRAĆENJE VOID-OVA, USLOVLJENO UZORKOVANJE I REGRESIJA RUKE #12 (HARD BOT + SAVETNIK)
// ---------------------------------------------------------------------------
test('recordObservedVoids i reconstructVoidSuits tačno beleže i boju i adut kad igrač ne seče', () => {
  const v = Rules.createEmptyVoidSuits();
  // Igrač 0 seče karo adutom tref -> nema KARO, ali MOŽDA ima TREF
  Rules.recordObservedVoids(v, 0, 'TREF', 'KARO', 'TREF');
  assert.deepEqual(v[0], ['KARO']);

  // Igrač 1 na tref baca karo (niti ima tref, niti ima adut tref) -> nema TREF
  Rules.recordObservedVoids(v, 1, 'KARO', 'TREF', 'TREF');
  assert.deepEqual(v[1], ['TREF']);

  // Igrač 2 na herc baca pik (niti ima herc, niti seče adutom tref) -> nema ni HERC ni TREF!
  Rules.recordObservedVoids(v, 2, 'PIK', 'HERC', 'TREF');
  assert.deepEqual(v[2].sort(), ['HERC', 'TREF']);

  // Rekonstrukcija iz trickLog + currentTrick (za oporavak iz localStorage)
  const handStub = {
    gameType: 'TREF',
    trickLog: [
      {
        plays: [
          { player: 1, card: card('KARO', '10') },
          { player: 2, card: card('KARO', 'K') },
          { player: 0, card: card('TREF', '9') }
        ]
      }
    ],
    currentTrick: [
      { player: 0, card: card('TREF', 'A') },
      { player: 1, card: card('KARO', '8') }
    ]
  };
  const rec = Rules.reconstructVoidSuits(handStub);
  assert.deepEqual(rec[0], ['KARO']);
  assert.deepEqual(rec[1], ['TREF']);
  assert.deepEqual(rec[2], []);

  const norm = Rules.normalizeLoadedMatchPayload({
    match: makeMatch(),
    hand: {
      phase: 'PLAYING',
      declarer: 0,
      gameType: 'TREF',
      hands: [[], [], []],
      activePlayers: [0, 1, 2],
      trickLog: handStub.trickLog,
      currentTrick: handStub.currentTrick
    }
  });
  assert.deepEqual(norm.hand.voidSuits[0], ['KARO']);
  assert.deepEqual(norm.hand.voidSuits[1], ['TREF']);
});

test('sampleConditionedHands poštuje zabranjene (void) boje sa i bez 2 karte u talonu', () => {
  const unseen = [
    card('KARO', '7'), card('KARO', '8'), card('KARO', '9'), card('KARO', 'Q'),
    card('TREF', '7'), card('TREF', '8'), card('TREF', 'Q'), card('TREF', 'K'),
    card('PIK', '8'), card('PIK', 'A'),
    card('HERC', '7'), card('HERC', '8'), card('HERC', 'J'), card('HERC', 'K')
  ]; // 14 karata = 6 za P0 + 6 za P2 + 2 odbačene (extra = 2)
  const voidSuits = { 0: ['KARO'], 1: ['TREF'], 2: ['HERC'] };

  let seed = 1234567;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 80; i++) {
    const deal = Rules.sampleConditionedHands({
      unseen,
      otherSeats: [0, 2],
      needBySeat: { 0: 6, 2: 6 },
      voidSuits,
      rng
    });
    assert.equal(deal[0].length, 6);
    assert.equal(deal[2].length, 6);
    assert.ok(deal[0].every(c => c.suit !== 'KARO'), 'P0 ne sme dobiti KARO');
    assert.ok(deal[2].every(c => c.suit !== 'HERC'), 'P2 ne sme dobiti HERC');
    const ids = new Set([...deal[0], ...deal[2]].map(c => c.id));
    assert.equal(ids.size, 12, 'Sve podeljene karte moraju biti jedinstvene');
  }
});

test('Regresija ruke #12: Hard bot i Savetnik čuvaju Q♣ na štihu #2 i izbegavaju Q♠ na štihu #4', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];

  // Minimalno sandbox okruženje za pozivanje stvarnih bot/coach funkcija iz index.html
  const makeEl = () => ({
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    style: {},
    dataset: {},
    addEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    appendChild() {},
    closest: () => null,
    textContent: '',
    innerHTML: '',
    value: '',
    checked: false
  });
  const sandbox = {
    console,
    Math,
    Date,
    Set,
    Map,
    Array,
    Object,
    JSON,
    Number,
    String,
    Boolean,
    RegExp,
    parseInt,
    parseFloat,
    isNaN,
    setTimeout: () => 0,
    clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr' },
      body: makeEl(),
      getElementById: () => makeEl(),
      querySelectorAll: () => [],
      querySelector: () => makeEl(),
      createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }),
      addEventListener() {}
    },
    window: {
      PreferansRules: Rules,
      addEventListener() {},
      innerWidth: 1440,
      AudioContext: null,
      webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hookCode = `
    globalThis.__testApi = {
      setMatchAndHand(m, h, diff) {
        match = m;
        hand = h;
        soloAssistConfig.botDifficulty = diff || 'hard';
        soloAssistConfig.beginnerMode = true;
        coachCache = { key: '', value: null };
      },
      runBot(p) {
        let picked = null;
        const origPlay = playCard;
        playCard = (pl, cid) => { picked = { player: pl, cardId: cid }; };
        try { botPlayCard(p); } finally { playCard = origPlay; }
        return picked;
      },
      runCoach() {
        coachCache = { key: '', value: null };
        return getBeginnerAdvice();
      },
      toEng(s) {
        return cirToEng(s);
      }
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  assert.ok(lastIifeIdx > 0, 'Očekivan IIFE završetak u index.html');
  const instrumented = mainScript.slice(0, lastIifeIdx) + hookCode + mainScript.slice(lastIifeIdx);
  vm.runInContext(instrumented, sandbox);
  const api = sandbox.__testApi;

  // ---- ŠTIH #2 iz ruke #12 ----
  // T(0) odigravač (TREF, rekontra, kontraGiver=2 Jovan).
  // Štih #1: M:10♦, J:K♦, T:9♣ -> T (T nema KARO).
  // Štih #2: T:A♣, M:8♦ (M nema TREF), na potezu Jovan (2) sa {7♣, 8♣, Q♣}.
  const hTrick2 = {
    phase: 'PLAYING',
    declarer: 0,
    gameType: 'TREF',
    isHandGame: false,
    kontraFactor: 4,
    kontraGiver: 2,
    inviter: null,
    following: [true, true, true],
    activePlayers: [0, 1, 2],
    originalTalon: [card('TREF', 'J'), card('PIK', 'K')],
    bidHistory: [],
    kontraLeadSuit: null,
    shownSuit: [null, 'KARO', null],
    partnerExplainNote: '',
    trickNumber: 2,
    trickResolving: false,
    tricksWon: [1, 0, 0],
    currentTrick: [
      { player: 0, card: card('TREF', 'A') },
      { player: 1, card: card('KARO', '8') }
    ],
    hands: [
      [card('PIK', '7'), card('PIK', '9'), card('PIK', '10'), card('PIK', 'K'), card('TREF', '10'), card('TREF', 'J'), card('TREF', 'K'), card('HERC', 'Q')],
      [card('PIK', 'J'), card('PIK', 'Q'), card('KARO', '7'), card('KARO', '9'), card('KARO', 'J'), card('HERC', '9'), card('HERC', '10'), card('HERC', 'A')],
      [card('PIK', '8'), card('PIK', 'A'), card('KARO', 'A'), card('TREF', '7'), card('TREF', '8'), card('TREF', 'Q'), card('HERC', '7'), card('HERC', '8'), card('HERC', 'K')]
    ],
    playedCardIds: new Set(['KARO_10', 'KARO_K', 'TREF_9', 'TREF_A', 'KARO_8']),
    voidSuits: { 0: ['KARO'], 1: ['TREF'], 2: [] },
    turn: 2
  };
  api.setMatchAndHand(makeMatch({ handNumber: 12 }), hTrick2, 'hard');
  const jovanPick = api.runBot(2);
  assert.equal(jovanPick.cardId, 'TREF_7', 'Hard bot Jovan na štihu #2 mora baciti 7♣ ispod A♣ (nikako Q♣!)');

  // Proveri i Savetnika kada igrač (0) prati i ne može da preuzme štih
  const hCoachLostTrick = {
    ...hTrick2,
    declarer: 2,
    kontraGiver: 0,
    turn: 0,
    currentTrick: [
      { player: 2, card: card('TREF', 'A') },
      { player: 1, card: card('KARO', '8') }
    ],
    hands: [hTrick2.hands[2], hTrick2.hands[1], hTrick2.hands[0]],
    voidSuits: { 0: [], 1: ['TREF'], 2: ['KARO'] }
  };
  api.setMatchAndHand(makeMatch({ handNumber: 12 }), hCoachLostTrick, 'hard');
  const coachLost = api.runCoach();
  assert.equal(coachLost.recommendedCardId, 'TREF_7', 'Savetnik mora preporučiti 7♣ kad se štih ne može preuzeti');
  assert.ok(coachLost.text.includes('Не можеш да преузмеш'), 'Savetnik treba da objasni čuvanje jakih karata');
  assert.ok(api.toEng(coachLost.text).includes('You cannot win this trick'), 'ENG prevod za izgubljen štih mora raditi');

  // ---- ŠTIH #4 iz ruke #12 ----
  // Posle štiha #3 (T:10♠, M:J♠, J:8♠ -> M), Milan (1) je na polazu!
  // Milan zna da T nema KARO i da sam nema TREF; sa CRN MC + voidSuits NE SME da krene u Q♠!
  const hTrick4 = {
    phase: 'PLAYING',
    declarer: 0,
    gameType: 'TREF',
    isHandGame: false,
    kontraFactor: 4,
    kontraGiver: 2,
    inviter: null,
    following: [true, true, true],
    activePlayers: [0, 1, 2],
    originalTalon: [card('TREF', 'J'), card('PIK', 'K')],
    bidHistory: [],
    kontraLeadSuit: null,
    shownSuit: [null, 'KARO', null],
    partnerExplainNote: '',
    trickNumber: 4,
    trickResolving: false,
    tricksWon: [2, 1, 0],
    currentTrick: [],
    hands: [
      [card('PIK', '7'), card('PIK', '9'), card('PIK', 'K'), card('TREF', '10'), card('TREF', 'J'), card('TREF', 'K'), card('HERC', 'Q')],
      [card('PIK', 'Q'), card('KARO', '7'), card('KARO', '9'), card('KARO', 'J'), card('HERC', '9'), card('HERC', '10'), card('HERC', 'A')],
      [card('PIK', 'A'), card('KARO', 'A'), card('TREF', '8'), card('TREF', 'Q'), card('HERC', '7'), card('HERC', '8'), card('HERC', 'K')]
    ],
    playedCardIds: new Set(['KARO_10', 'KARO_K', 'TREF_9', 'TREF_A', 'KARO_8', 'TREF_7', 'PIK_10', 'PIK_J', 'PIK_8']),
    voidSuits: { 0: ['KARO'], 1: ['TREF'], 2: [] },
    turn: 1
  };
  api.setMatchAndHand(makeMatch({ handNumber: 12 }), hTrick4, 'hard');
  let qPikCount = 0;
  for (let run = 0; run < 5; run++) {
    const milanPick = api.runBot(1);
    if (milanPick.cardId === 'PIK_Q') qPikCount++;
  }
  assert.equal(qPikCount, 0, 'Hard bot Milan na štihu #4 NE SME da krene u Q♠ (mora A♥ ili skraćivanje aduta u KARO)');

  // Proveri i Savetnika u situaciji kad partner već nosi štih kao poslednji na potezu
  const hCoachPartnerWins = {
    ...hTrick4,
    declarer: 2,
    kontraGiver: 1,
    turn: 0,
    currentTrick: [
      { player: 2, card: card('HERC', 'Q') },
      { player: 1, card: card('HERC', 'A') }
    ],
    hands: [
      [card('HERC', '7'), card('HERC', 'K'), card('PIK', '8')],
      [card('PIK', 'Q'), card('KARO', '7')],
      [card('PIK', 'K'), card('TREF', 'K')]
    ],
    voidSuits: { 0: [], 1: ['TREF'], 2: ['KARO'] }
  };
  api.setMatchAndHand(makeMatch({ handNumber: 12 }), hCoachPartnerWins, 'hard');
  const coachPartner = api.runCoach();
  assert.equal(coachPartner.recommendedCardId, 'HERC_7', 'Savetnik ne sme da prebaci partnerovog A♥ kraljem K♥');
  assert.ok(coachPartner.text.includes('Партнер већ носи штих'), 'Savetnik treba da objasni da partner već nosi štih');
  assert.ok(api.toEng(coachPartner.text).includes('Partner already wins this trick'), 'ENG prevod za partner-nosi mora raditi');

  // Proveri i Savetnika u Milanovoj poziciji na štihu #4 (skraćivanje aduta jer odigravač nema KARO!)
  const hCoachForce = {
    ...hTrick4,
    declarer: 1,
    kontraGiver: 2,
    turn: 0,
    hands: [hTrick4.hands[1], hTrick4.hands[0], hTrick4.hands[2]],
    voidSuits: { 0: ['TREF'], 1: ['KARO'], 2: [] },
    shownSuit: ['KARO', null, null],
    originalTalon: [card('TREF', 'J'), card('PIK', 'K')]
  };
  api.setMatchAndHand(makeMatch({ handNumber: 12 }), hCoachForce, 'hard');
  const coachForce = api.runCoach();
  assert.notEqual(coachForce.recommendedCardId, 'PIK_Q', 'Savetnik na štihu #4 NE SME da preporuči Q♠');
  assert.equal(coachForce.recommendedCardId.startsWith('KARO_'), true, 'Savetnik treba da preporuči KARO za skraćivanje aduta');
  assert.ok(coachForce.text.includes('Скраћивање адута'), 'Savetnik treba da objasni skraćivanje aduta');
  assert.ok(api.toEng(coachForce.text).includes('Forcing defense: declarer is void in'), 'ENG prevod za skraćivanje aduta mora raditi');
});

// ---------------------------------------------------------------------------
// 9. UI/UX, TABLA FULLSCREEN, ISTORIJA DOLASKA, MINI-MENI I GLASOVNE NAJAVE (TTS)
// ---------------------------------------------------------------------------
test('callHistory normalizacija, izolacija soloAssistConfig, Tabla toggle, Игра ▾ mini-meni i TTS najave', () => {
  // 1) Normalizacija starih sačuvanih partija bez callHistory / bidHistory
  const norm = Rules.normalizeLoadedMatchPayload({
    match: makeMatch(),
    hand: {
      phase: 'PLAYING',
      declarer: 0,
      gameType: 'HERC',
      hands: [[], [], []],
      activePlayers: [0, 1, 2],
      currentTrick: []
    }
  });
  assert.deepEqual(norm.hand.bidHistory, []);
  assert.deepEqual(norm.hand.callHistory, []);

  // 2) Sandbox za testiranje stvarnog koda iz index.html sa mock DOM-om i mock speechSynthesis
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];

  const makeEl = (tag = 'div', id = '') => {
    const classes = new Set();
    const attrs = {};
    const listeners = {};
    const el = {
      tagName: String(tag).toUpperCase(),
      id,
      style: { setProperty() {} },
      dataset: {},
      children: [],
      textContent: '',
      _innerHTML: '',
      value: '',
      checked: false,
      disabled: false,
      offsetHeight: 56,
      className: '',
      classList: {
        add(...cs) { cs.forEach(c => classes.add(c)); },
        remove(...cs) { cs.forEach(c => classes.delete(c)); },
        toggle(c, force) {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c); else classes.delete(c);
          return next;
        },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      addEventListener(type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      click() { (listeners.click || []).forEach(fn => fn({ currentTarget: el, preventDefault() {} })); },
      appendChild(child) { el.children.push(child); return child; },
      querySelectorAll: () => [],
      querySelector: () => null,
      closest: () => null,
      scrollIntoView() {}
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return el._innerHTML; },
      set(v) { el._innerHTML = String(v); if (v === '') el.children = []; }
    });
    Object.defineProperty(el, 'options', {
      get() { return el.children; }
    });
    return el;
  };

  const els = {};
  const getEl = (id) => {
    if (!els[id]) els[id] = makeEl('div', id);
    return els[id];
  };
  const headerEl = makeEl('header', 'top-header');

  const spoken = [];
  function MockUtterance(text) {
    this.text = text;
    this.voice = null;
    this.lang = '';
    this.pitch = 1;
    this.rate = 1;
  }
  const mockVoices = [
    { name: 'Milica', lang: 'sr-RS', voiceURI: 'sr-1' },
    { name: 'Lana', lang: 'hr-HR', voiceURI: 'hr-1' }
  ];
  const mockSynth = {
    getVoices: () => mockVoices,
    speak: (u) => spoken.push({ text: u.text, lang: u.lang, voice: u.voice ? u.voice.name : null, pitch: u.pitch }),
    cancel: () => {},
    resume: () => {},
    addEventListener: () => {}
  };

  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0,
    clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', style: { setProperty() {} } },
      body: makeEl('body'),
      getElementById: getEl,
      querySelector: (sel) => sel === 'header' ? headerEl : null,
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
      createTreeWalker: () => ({ nextNode: () => null }),
      addEventListener() {}
    },
    window: {
      PreferansRules: Rules,
      speechSynthesis: mockSynth,
      SpeechSynthesisUtterance: MockUtterance,
      addEventListener() {},
      innerWidth: 412, // telefon
      AudioContext: null,
      webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__uiApi = {
      getConfigs: () => ({ display: displayConfig, solo: soloAssistConfig }),
      setHand(m, h) { match = m; hand = h; prijavaMenuOpen = false; },
      getHand: () => hand,
      render() { renderAll(); },
      renderActions() { renderActionPanel(); },
      declare: (g) => declareGame(g),
      follow: (p, a) => handleFollowStatement(p, a),
      rekontra: (p, d) => handleRekontraDecision(p, d),
      toLat: (s) => cyrToLat(s),
      toEng: (s) => cirToEng(s),
      exactEng: (s) => ENG_EXACT[s]
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__uiApi;

  // A) Izolacija soloAssistConfig vs displayConfig
  const { display, solo } = api.getConfigs();
  assert.equal('showScoreboard' in solo, false, 'showScoreboard NE sme biti u soloAssistConfig');
  assert.equal('voiceEnabled' in solo, false, 'voiceEnabled NE sme biti u soloAssistConfig');
  assert.equal('voicePlayers' in solo, false, 'voicePlayers NE sme biti u soloAssistConfig');
  assert.equal(display.showScoreboard, false, 'Na telefonu (412px) Tabla po defaultu počinje zatvorena');
  assert.deepEqual(Array.from(display.voicePlayers), ['sr-RS', 'hr-HR', 'bs-BA']);

  // B) Tabla toggle menja showScoreboard, .table-fullscreen i aria-pressed
  const m = makeMatch({ handNumber: 1 });
  const hBid = {
    phase: 'BIDDING', dealer: 2, forehand: 0, turn: 0,
    passedBid: [false, false, false], hasSpokenRegular: [false, false, false], hasFirstWord: [false, false, false],
    currentBid: 0, highestBidder: null, bidHistory: [], callHistory: [],
    prijavaMode: false, prijavaLevel: 0, prijavaLeader: null, prijavaIgraPlayers: [],
    prijavaSuitIndex: 0, prijavaBestSuit: null, prijavaSuitWinner: null, isHandGame: false,
    bubbles: ['', '', ''], declarer: null, gameType: null, contractValue: 0,
    isRefeHand: false, isUnrefedPikTalon: false,
    callOrder: [], callIndex: 0, following: [false, false, false], callDecisions: [null, null, null],
    inviter: null, kontraFactor: 1, kontraGiver: null, kontraOrder: [], kontraIndex: 0,
    activePlayers: [], trickLeader: null, currentTrick: [], tricksWon: [0, 0, 0],
    trickNumber: 1, trickResolving: false, trickLog: [], playedCardIds: new Set(),
    voidSuits: Rules.createEmptyVoidSuits(), offer: null,
    hands: [[card('PIK', 'A')], [card('KARO', 'A')], [card('HERC', 'A')]],
    originalTalon: [card('TREF', '7'), card('TREF', '8')]
  };
  api.setHand(m, hBid);
  api.render();
  assert.equal(getEl('btn-toggle-score').getAttribute('aria-pressed'), 'false');
  assert.equal(getEl('workspace-grid').classList.contains('table-fullscreen'), true);
  assert.ok(getEl('btn-toggle-score').className.includes('bg-slate-800'), 'Zatvorena Tabla mora biti siva, ne zelena');

  getEl('btn-toggle-score').click();
  assert.equal(display.showScoreboard, true);
  assert.equal(getEl('btn-toggle-score').getAttribute('aria-pressed'), 'true');
  assert.equal(getEl('workspace-grid').classList.contains('table-fullscreen'), false);
  assert.ok(getEl('btn-toggle-score').className.includes('bg-emerald-700'), 'Otvorena Tabla mora biti zelena');

  // C) Licitacija: odvojeno "Даље" od broja i mini-meni "Игра ▾" -> "Игра", "Бетл", "Санс"
  const collectTexts = (node) => {
    const out = [];
    if (node.textContent) out.push(node.textContent);
    (node.children || []).forEach(ch => out.push(...collectTexts(ch)));
    return out;
  };
  const textsClosed = collectTexts(getEl('action-buttons'));
  assert.ok(textsClosed.includes('Даље'), 'Mora postojati dugme Даље');
  assert.ok(textsClosed.includes('2'), 'Mora postojati dugme 2');
  assert.ok(textsClosed.includes('Игра ▾'), 'Mora postojati mini-meni dugme Игра ▾');
  assert.equal(textsClosed.includes('Бетл'), false, 'Бетл mora biti skriven dok se ne otvori Игра ▾');
  assert.equal(textsClosed.includes('Санс'), false, 'Санс mora biti skriven dok se ne otvori Игра ▾');

  // Klik na "Игра ▾" otvara mini-meni sa 3 opcije
  const findBtnByText = (node, txt) => {
    if (node.tagName === 'BUTTON' && node.textContent === txt) return node;
    for (const ch of (node.children || [])) {
      const f = findBtnByText(ch, txt);
      if (f) return f;
    }
    return null;
  };
  findBtnByText(getEl('action-buttons'), 'Игра ▾').click();
  const textsOpen = collectTexts(getEl('action-buttons'));
  assert.ok(textsOpen.includes('Игра ▴'));
  assert.ok(textsOpen.includes('Игра'));
  assert.ok(textsOpen.includes('Бетл'));
  assert.ok(textsOpen.includes('Санс'));

  // D) Glasovne najave (TTS) + callHistory tok + vidljivost #bid-history-box u PLAYING
  display.voiceEnabled = true;
  hBid.phase = 'DECLARE';
  hBid.declarer = 0;
  hBid.currentBid = 2;
  hBid.bidHistory = [{ player: 0, text: '2', type: 'bid', val: 2 }, { player: 1, text: 'Даље', type: 'pass' }, { player: 2, text: 'Даље', type: 'pass' }];
  api.declare('HERC');     // P0: Kontrakt Herc (sr-RS -> Milica)
  api.follow(1, 'PASS');   // P1: Ne pratim (hr-HR -> Lana)
  api.follow(2, 'KONTRA'); // P2: Kontra! (bs-BA -> fallback Lana sa različitom visinom tona)
  api.rekontra(0, true);   // P0: Rekontra! (sr-RS -> Milica)

  const hNow = api.getHand();
  assert.equal(hNow.phase, 'PLAYING');
  assert.equal(hNow.callHistory.length, 4);
  assert.deepEqual(Array.from(hNow.callHistory, x => x.type), ['contract', 'pass', 'kontra', 'rekontra']);
  assert.equal(getEl('bid-history-box').classList.contains('hidden'), false, 'Историја лицитације и доласка mora ostati vidljiva u PLAYING');
  assert.ok(getEl('bid-history-list').innerHTML.includes('Долазак:'));
  assert.ok(getEl('bid-history-list').innerHTML.includes('Контра!'));
  assert.ok(getEl('bid-history-list').innerHTML.includes('Реконтра!'));

  // Provera TTS poziva i različitih visina tona za 3 igrača
  assert.equal(spoken.length, 4);
  assert.equal(spoken[0].voice, 'Milica');
  assert.equal(spoken[0].text, 'Igram Herc');
  assert.equal(spoken[1].voice, 'Lana');
  assert.equal(spoken[1].text, 'Ne pratim');
  assert.equal(spoken[2].text, 'Kontra!');
  assert.notEqual(spoken[1].pitch, spoken[2].pitch, 'Milan i Jovan moraju imati različitu visinu tona i kad dele isti regionalni glas');
  assert.equal(spoken[3].text, 'Rekontra!');

  // E) ENG prevodi za nove oznake
  assert.equal(api.exactEng('Историја лицитације и доласка'), 'Bidding & Contract History');
  assert.equal(api.exactEng('Игра ▾'), 'Hand Game ▾');
  assert.equal(api.toEng('Контракт: Херц'), 'Contract: Herc');
  assert.equal(api.toEng('Зовем (Јован)'), 'Invite (Jovan)');
  assert.equal(api.toEng('Играмо (×2)'), 'Play on (×2)');
  assert.equal(api.toLat('🗣️ Глас: ИСКЉ'), '🗣️ Glas: ISKLJ');
  assert.equal(api.toLat('🎓 Почетник: УКЉ'), '🎓 Početnik: UKLJ');
  assert.equal(api.toLat('Љубав'), 'Ljubav');
});

// ---------------------------------------------------------------------------
// 10. WINDOWS CHROME: REZERVNI GLAS, FONETSKA ADAPTACIJA, UPUTSTVO I OSVEŽAVANJE GLASOVA
// ---------------------------------------------------------------------------
test('Windows Chrome bez sr/hr/bs glasova koristi rezervni glas (ne ćuti), uputstvo i 🔄 Osveži nalaze Microsoft Matej', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];

  const makeEl = (tag = 'div', id = '') => {
    const classes = new Set();
    const attrs = {};
    const listeners = {};
    const el = {
      tagName: String(tag).toUpperCase(), id,
      style: { setProperty() {} }, dataset: {}, children: [],
      textContent: '', _innerHTML: '', value: '', checked: false, disabled: false,
      offsetHeight: 56, className: '',
      classList: {
        add(...cs) { cs.forEach(c => classes.add(c)); },
        remove(...cs) { cs.forEach(c => classes.delete(c)); },
        toggle(c, force) {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c); else classes.delete(c);
          return next;
        },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      click() { (listeners.click || []).forEach(fn => fn({ currentTarget: el, preventDefault() {} })); },
      appendChild(child) { el.children.push(child); return child; },
      querySelectorAll: () => [], querySelector: () => null, closest: () => null,
      scrollIntoView() {}
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return el._innerHTML; },
      set(v) { el._innerHTML = String(v); if (v === '') el.children = []; }
    });
    Object.defineProperty(el, 'options', { get() { return el.children; } });
    return el;
  };
  const els = {};
  const getEl = (id) => (els[id] = els[id] || makeEl('div', id));
  const headerEl = makeEl('header', 'top-header');

  const spoken = [];
  function MockUtterance(text) { this.text = text; this.voice = null; this.lang = ''; this.pitch = 1; this.rate = 1; }
  // Podrazumevani Windows 11 + Google Chrome: nema nijednog sr/hr/bs glasa
  const mockVoices = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US', voiceURI: 'ms-david', default: true },
    { name: 'Google polski', lang: 'pl-PL', voiceURI: 'g-pl', default: false }
  ];
  const mockSynth = {
    getVoices: () => mockVoices.slice(),
    speak: (u) => spoken.push({ text: u.text, lang: u.lang, voice: u.voice ? u.voice.name : null }),
    cancel: () => {}, resume: () => {}, addEventListener: () => {},
    speaking: false, pending: false, paused: false
  };
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', style: { setProperty() {} } },
      body: makeEl('body'),
      getElementById: getEl,
      querySelector: (sel) => sel === 'header' ? headerEl : null,
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
      createTreeWalker: () => ({ nextNode: () => null }),
      addEventListener() {}
    },
    window: {
      PreferansRules: Rules, speechSynthesis: mockSynth, SpeechSynthesisUtterance: MockUtterance,
      addEventListener() {}, innerWidth: 1280, AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__voiceApi = {
      getConfigs: () => ({ display: displayConfig, solo: soloAssistConfig }),
      speak: (seat, txt, opts) => speakPlayerAction(seat, txt, opts || {}),
      resolve: (seat) => resolvePlayerVoice(seat),
      adapt: (t, l) => adaptTextForVoiceLang(t, l),
      toEng: (s) => cirToEng(s)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__voiceApi;
  const { display, solo } = api.getConfigs();

  // A) Otvaranje podešavanja: status prijavljuje rezervni glas i lista SVE detektovane glasove
  getEl('modal-settings').classList.add('hidden');
  getEl('btn-settings').click();
  const status1 = getEl('voice-device-status').textContent;
  assert.ok(status1.includes('Google polski'), `Status mora navesti rezervni glas, dobijeno: ${status1}`);
  const optTexts = Array.from(getEl('cfg-voice-0').options, o => o.textContent);
  assert.ok(optTexts.some(t => t.startsWith('• Microsoft David')), 'Lista mora sadržati • Microsoft David');
  assert.ok(optTexts.some(t => t.startsWith('• Google polski')), 'Lista mora sadržati • Google polski');

  // B) Izgovor NE sme ostati voice=null + lang=sr-RS (Windows Chrome tada tiho odbaci najavu)
  display.voiceEnabled = true;
  const r0 = api.resolve(0);
  assert.equal(r0.isFallback, true);
  assert.equal(r0.voice.name, 'Google polski', 'Prioritet rezervnog glasa: sl -> pl -> cs/sk -> it/es/de -> podrazumevani');
  assert.equal(api.speak(0, 'Moje, četiri'), true);
  const last1 = spoken[spoken.length - 1];
  assert.equal(last1.voice, 'Google polski');
  assert.equal(last1.lang, 'pl-PL');
  assert.equal(last1.text, 'Moje, czetiri', 'Poljski glas dobija fonetsku adaptaciju č -> cz');
  assert.equal(api.adapt('Šest, Đorđe, žir', 'en-US'), 'Shest, Djordje, zhir');
  assert.equal(api.adapt('Moje, četiri', 'hr-HR'), 'Moje, četiri');

  // C) Uputstvo za glasove se otvara/zatvara uz aria-expanded
  getEl('voice-help-box').classList.add('hidden');
  getEl('btn-toggle-voice-help').click();
  assert.equal(getEl('voice-help-box').classList.contains('hidden'), false);
  assert.equal(getEl('btn-toggle-voice-help').getAttribute('aria-expanded'), 'true');
  getEl('btn-toggle-voice-help').click();
  assert.equal(getEl('voice-help-box').classList.contains('hidden'), true);
  assert.equal(getEl('btn-toggle-voice-help').getAttribute('aria-expanded'), 'false');

  // D) Korisnik instalira Microsoft Matej (Windows Settings -> Speech) i klikne 🔄 Osveži glasove
  mockVoices.push({ name: 'Microsoft Matej - Croatian (Croatia)', lang: 'hr-HR', voiceURI: 'hr-matej', default: false });
  getEl('btn-refresh-voices').click();
  const r1 = api.resolve(0);
  assert.equal(r1.isFallback, false);
  assert.equal(r1.voice.name, 'Microsoft Matej - Croatian (Croatia)');
  api.speak(0, 'Moje, četiri');
  const last2 = spoken[spoken.length - 1];
  assert.equal(last2.voice, 'Microsoft Matej - Croatian (Croatia)');
  assert.equal(last2.lang, 'hr-HR');
  assert.equal(last2.text, 'Moje, četiri', 'Domaći glas ne sme dobiti poljsku adaptaciju');
  const status2 = getEl('voice-device-status').textContent;
  assert.ok(status2.includes('Пронађено гласова за наш језик: 1 (hr-HR)'), `Status posle osvežavanja: ${status2}`);
  assert.ok(Array.from(getEl('cfg-voice-1').options, o => o.textContent).some(t => t.startsWith('★ Microsoft Matej')));

  // E) ENG prevodi: bez oštećenih reči i bez kolizija kratkih fragmenata
  const eFb = api.toEng(status1);
  assert.ok(eFb.startsWith('No local sr/hr/bs voice found — currently using browser fallback voice (Google polski)'), eFb);
  assert.equal(api.toEng('Подешавањима'), 'Settings');
  assert.ok(!/Under/.test(api.toEng('Подешавања')), 'Под NE sme da se zameni unutar reči Подешавања');
  assert.equal(api.toEng('Под '), 'Under ');
  assert.equal(api.toEng('(преузми Српски / Хрватски / Босански).'), '(download Serbian / Croatian / Bosnian).');
  assert.ok(api.toEng('Препорука: имаш предност — кликни „Моје (3)“.').includes('you have priority — click "Hold (3)".'),
    'Regex saveta „кликни „Моје““ mora i dalje da radi');
  assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(api.toEng(status2)), 'ENG status ne sme sadržati ćirilicu');

  // F) soloAssistConfig ostaje izolovan od glasovnih podešavanja
  assert.equal('voiceEnabled' in solo, false);
  assert.equal('voicePlayers' in solo, false);
});

// ---------------------------------------------------------------------------
// 11. REGRESIJA RUKE #39: iPREF ISTINITA LICITACIJA, SANS 2p/3p MC I POLAZ
// ---------------------------------------------------------------------------
test('Regresija ruke #39: tačna iPREF istinita licitacija, estimateSansPower, 2p vs 3p Sans MC i siguran polaz Hard bota', () => {
  // 1) Tačna iPREF Dodatak pravila za hasTruthfulSuitStrength
  assert.equal(Rules.hasTruthfulSuitStrength([
    card('HERC', 'A'), card('HERC', '10'), card('HERC', '9'), card('HERC', '7')
  ], 'HERC'), false, 'Golo A-10-9-7 bez bočne podrške NIJE dobra boja');
  assert.equal(Rules.hasTruthfulSuitStrength([
    card('HERC', 'Q'), card('HERC', 'J'), card('HERC', '9'), card('HERC', '8')
  ], 'HERC'), false, 'Golo Q-J-9-8 bez bočne podrške NIJE dobra boja');
  // Jovan iz ruke #39: Q-J-9-8♥ + A♠ K♠ 10♠ -> jeste dobra
  assert.equal(Rules.hasTruthfulSuitStrength([
    card('PIK', '10'), card('PIK', 'K'), card('PIK', 'A'),
    card('KARO', '8'), card('KARO', 'Q'), card('TREF', '7'),
    card('HERC', '8'), card('HERC', '9'), card('HERC', 'J'), card('HERC', 'Q')
  ], 'HERC'), true, 'Q-J-9-8♥ uz A♠ i K♠ sa strane JESTE dobra boja (iPREF Dodatak)');
  // Q-x-x-x uz još jednu dobru boju od 4 karte -> jeste dobra
  assert.equal(Rules.hasTruthfulSuitStrength([
    card('HERC', 'Q'), card('HERC', '9'), card('HERC', '8'), card('HERC', '7'),
    card('PIK', 'A'), card('PIK', 'K'), card('PIK', '9'), card('PIK', '7')
  ], 'HERC'), true, 'Q-x-x-x uz drugu dobru boju od 4 karte (A-K-9-7) JESTE dobra boja');
  // J-10-9-8 bez A/K/Q u boji ne prolazi ni uz A i K sa strane
  assert.equal(Rules.hasTruthfulSuitStrength([
    card('HERC', 'J'), card('HERC', '10'), card('HERC', '9'), card('HERC', '8'),
    card('PIK', 'A'), card('KARO', 'K')
  ], 'HERC'), false, 'J-10-9-8 bez A/K/Q u boji NIJE dobra ni uz A i K sa strane');
  // Svakih 5 karata je dobro
  assert.equal(Rules.hasTruthfulSuitStrength([
    card('TREF', '7'), card('TREF', '8'), card('TREF', '9'), card('TREF', '10'), card('TREF', 'J')
  ], 'TREF'), true, 'Svakih 5 karata je dobra boja (iPREF Dodatak)');

  // 2) estimateSansPower razlikuje pravu Sans ruku od slabog 2A+2K minimuma
  const tiHand39 = [
    card('PIK', 'Q'),
    card('KARO', '7'), card('KARO', '9'), card('KARO', '10'), card('KARO', 'K'), card('KARO', 'A'),
    card('TREF', '9'), card('TREF', 'Q'), card('TREF', 'K'),
    card('HERC', 'A')
  ];
  const weak2A2K = [
    card('PIK', 'A'), card('PIK', '7'),
    card('HERC', 'A'), card('HERC', '8'), card('HERC', '9'),
    card('KARO', 'K'), card('KARO', '9'),
    card('TREF', 'K'), card('TREF', '8'), card('TREF', '10')
  ];
  assert.ok(Rules.estimateSansPower(tiHand39) >= 6.4, `Očekivano >= 6.4 za pravu Sans ruku, dobijeno ${Rules.estimateSansPower(tiHand39)}`);
  assert.ok(Rules.estimateSansPower(weak2A2K) < 4.5, `Očekivano < 4.5 za slab 2A+2K, dobijeno ${Rules.estimateSansPower(weak2A2K)}`);

  // 3) VM sandbox za stvarni kod iz index.html
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const makeEl = () => ({
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty() {} }, dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { return c; }, textContent: '', innerHTML: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 1280,
      AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__h39 = {
      setHand(m, h, diff) { match = m; hand = h; soloAssistConfig.botDifficulty = diff || 'hard'; },
      simDef: (cards, game, trials, seat, solo2p) => mcSimulateAsDefender(cards, game, trials, seat, solo2p),
      runBotPlay(p) {
        let picked = null;
        const orig = playCard;
        playCard = (pl, cid) => { picked = { player: pl, cardId: cid }; };
        try { botPlayCard(p); } finally { playCard = orig; }
        return picked;
      },
      runBotKontra(p) {
        let picked = null;
        const orig = handleKontraRoundAction;
        handleKontraRoundAction = (pl, act) => { picked = { player: pl, action: act }; };
        try { botKontraRound(p); } finally { handleKontraRoundAction = orig; }
        return picked;
      },
      toEng: (s) => cirToEng(s)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__h39;

  const milan39 = [
    card('PIK', '8'), card('PIK', 'J'),
    card('KARO', 'J'),
    card('TREF', '8'), card('TREF', '10'), card('TREF', 'J'), card('TREF', 'A'),
    card('HERC', '7'), card('HERC', '10'), card('HERC', 'K')
  ];
  const jovan39 = [
    card('PIK', '10'), card('PIK', 'K'), card('PIK', 'A'),
    card('KARO', '8'), card('KARO', 'Q'),
    card('TREF', '7'),
    card('HERC', '8'), card('HERC', '9'), card('HERC', 'J'), card('HERC', 'Q')
  ];
  const twoAcesCtrl = [
    card('PIK', 'A'), card('PIK', '8'),
    card('KARO', '8'), card('KARO', '9'),
    card('TREF', 'A'), card('TREF', '8'), card('TREF', '7'),
    card('HERC', '9'), card('HERC', '8'), card('HERC', '7')
  ];
  const m = makeMatch({ handNumber: 39 });
  const talon39 = [card('KARO', 'A'), card('KARO', '7')];
  const baseHand = {
    phase: 'PLAYING', dealer: 2, forehand: 0, declarer: 0, gameType: 'SANS',
    isHandGame: false, isUnrefedPikTalon: false, kontraFactor: 1, kontraGiver: null, inviter: null,
    originalTalon: talon39, bidHistory: [], callHistory: [],
    callOrder: [1, 2], callIndex: 1, following: [true, true, false],
    activePlayers: [0, 1], currentTrick: [], trickNumber: 1, tricksWon: [0, 0, 0],
    playedCardIds: new Set(), voidSuits: Rules.createEmptyVoidSuits(),
    shownSuit: { 0: null, 1: null, 2: null }, kontraLeadSuit: null,
    hands: [tiHand39, milan39, jovan39]
  };
  api.setHand(m, baseHand, 'hard');

  // A) Milan na Sansu iz ruke #39 ne sme dobijati naduvan probBreak (ranije 62–65%)
  const sim3Milan = api.simDef(milan39, 'SANS', 100, 1, false);
  assert.ok(sim3Milan.probBreak < 48, `Milan na Sansu ne sme imati naduvan probBreak, dobijeno ${sim3Milan.probBreak}%`);

  // B) Kontrola: dva sigurna keca -> sim2 >= 90% i botKontraRound bira SAM (ne ZOVEM)
  const hTwoAces = { ...baseHand, phase: 'KONTRA_ROUND', hands: [tiHand39, twoAcesCtrl, jovan39] };
  api.setHand(m, hTwoAces, 'standard');
  const sim2TwoAces = api.simDef(twoAcesCtrl, 'SANS', 80, 1, true);
  assert.ok(sim2TwoAces.probTwoTricks >= 90, `Dva keca na Sansu (2p SAM) moraju imati ≥90% za 2 štiha, dobijeno ${sim2TwoAces.probTwoTricks}%`);
  const krRes = api.runBotKontra(1);
  assert.equal(krRes.action, 'SAM', `Sa dva keca bot treba da igra SAM, dobijeno ${krRes.action}`);

  // C) Drugi pratilac (mySeat = 2) u Sansu — proverava ispravan redosled sedenja za oba režima (3p i 2p)
  const hDef2 = { ...baseHand, activePlayers: [0, 1, 2], following: [true, true, true] };
  api.setHand(m, hDef2, 'standard');
  const s3d2 = api.simDef(jovan39, 'SANS', 60, 2, false);
  const s2d2 = api.simDef(jovan39, 'SANS', 60, 2, true);
  assert.ok(s3d2.avgMyTricks >= 0 && s3d2.avgMyTricks <= 10);
  assert.ok(s2d2.avgMyTricks >= 0 && s2d2.avgMyTricks <= 10);

  // D) Hard bot na štihu #1 u Sansu (SAM protiv talona A♦ 7♦) NE sme da krene goli KARO_J ni HERC_K; bira TREF/PIK
  api.setHand(m, baseHand, 'hard');
  for (let i = 0; i < 10; i++) {
    const play = api.runBotPlay(1);
    assert.notEqual(play.cardId, 'KARO_J', `Pokušaj #${i + 1}: Hard bot NE sme da krene goli KARO_J u kupljeni A♦ 7♦!`);
    assert.notEqual(play.cardId, 'HERC_K', `Pokušaj #${i + 1}: Hard bot NE sme da ruši K♥ na štihu #1!`);
    assert.ok(play.cardId.startsWith('TREF_') || play.cardId.startsWith('PIK_'), `Pokušaj #${i + 1}: Hard bot treba da krene sigurnu TREF ili PIK kartu, dobijeno ${play.cardId}`);
  }

  // E) ENG prevod za ažurirane tekstove pravila i savetnika bez ostataka ćirilice
  const coachPassSr = 'Препорука: „Даље“. По iPREF правилу истините лицитације са 3–4 карте треба A-K, A-Q, A-J или K-Q на челу (или 4 карте уз A и K са стране / још једну добру боју од 4–5 карата), односно било којих 5 карата — немој доводити саиграча у заблуду.';
  const coachPassEng = api.toEng(coachPassSr);
  assert.ok(coachPassEng.includes('By iPREF truthful bidding rules'), `ENG prevod saveta nije uspeo: ${coachPassEng}`);
  assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(coachPassEng), `Ostala ćirilica u ENG savetu: ${coachPassEng}`);

  const samZovemSr = 'Симулација: сам ~2.1 шт. (≥2 штиха: 70%), са партнером 4+ шт.: 45%. Препорука: „Сам“.';
  const samZovemEng = api.toEng(samZovemSr);
  assert.ok(samZovemEng.includes('solo ~2.1 tr. (≥2 tricks: 70%), with partner 4+ tr.: 45%'), samZovemEng);
  assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(samZovemEng), `Ostala ćirilica u ENG sam/zovem: ${samZovemEng}`);

  const kontraZovemSr = 'Симулација за 5 штихова заједно: 30%. Сам (≥2 штиха: 62%), са партнером 4+ шт.: 71% — препорука: „Зовем“.';
  const kontraZovemEng = api.toEng(kontraZovemSr);
  assert.ok(kontraZovemEng.includes('Solo (≥2 tricks: 62%), with partner 4+ tr.: 71%'), kontraZovemEng);
  assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(kontraZovemEng), `Ostala ćirilica u ENG kontra/zovem: ${kontraZovemEng}`);
});

// ---------------------------------------------------------------------------
// 12. REGRESIJA RUKE #42 I #46, UBRZANA IGRA BOTOVA I POTVRDA ZA NOVU PARTIJU
// ---------------------------------------------------------------------------
test('Regresija ruke #42/#46, ubrzana igra između botova (solo) i potvrda za Novu partiju', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(
    /id="btn-new-match"[^>]*class="[^"]*ml-auto/.test(html),
    'Dugme Нова партија mora imati ml-auto radi razdvajanja od dugmeta Табла na telefonu'
  );
  assert.ok(html.includes('id="modal-confirm-new-match"'), 'Nedostaje modal potvrde za Novu partiju');
  assert.ok(html.includes('id="cfg-fast-bot-hands"'), 'Nedostaje opcija #cfg-fast-bot-hands u Podešavanjima');

  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];

  const makeEl = (tag = 'div', id = '') => {
    const classes = new Set();
    const attrs = {};
    const listeners = {};
    const el = {
      tagName: String(tag).toUpperCase(), id,
      style: { setProperty() {} }, dataset: {}, children: [],
      textContent: '', _innerHTML: '', value: '', checked: false, disabled: false,
      offsetHeight: 56, className: '',
      classList: {
        add(...cs) { cs.forEach(c => classes.add(c)); },
        remove(...cs) { cs.forEach(c => classes.delete(c)); },
        toggle(c, force) {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c); else classes.delete(c);
          return next;
        },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      click() { (listeners.click || []).forEach(fn => fn({ currentTarget: el, preventDefault() {} })); },
      appendChild(child) { el.children.push(child); return child; },
      querySelectorAll: () => [], querySelector: () => null, closest: () => null,
      scrollIntoView() {}
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return el._innerHTML; },
      set(v) { el._innerHTML = String(v); if (v === '') el.children = []; }
    });
    Object.defineProperty(el, 'options', { get() { return el.children; } });
    return el;
  };
  const els = {};
  const getEl = (id) => (els[id] = els[id] || makeEl('div', id));
  const headerEl = makeEl('header', 'top-header');

  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', style: { setProperty() {} } },
      body: makeEl('body'),
      getElementById: getEl,
      querySelector: (sel) => sel === 'header' ? headerEl : null,
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
      createTreeWalker: () => ({ nextNode: () => null }),
      addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 412,
      AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t23 = {
      getConfigs: () => ({ room: roomConfig, display: displayConfig, solo: soloAssistConfig }),
      setState(m, h, diff) {
        match = m; hand = h;
        soloAssistConfig.botDifficulty = diff || 'hard';
        soloAssistConfig.beginnerMode = true;
        coachCache = { key: '', value: null };
      },
      getMatch: () => match,
      getHand: () => hand,
      getLastSummary: () => lastSummary,
      runCoach() { coachCache = { key: '', value: null }; return getBeginnerAdvice(); },
      runBotTalon: (p) => botTakeTalonAndDeclare(p),
      startPlay: () => startPlayingPhase(),
      exactEng: (s) => ENG_EXACT[s],
      toEng: (s) => cirToEng(s)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t23;
  const { room, display, solo } = api.getConfigs();

  // 1) Ruka #46 regresija (5 uzastopnih pokretanja): Savetnik preporučuje Herc ♥ i bacanje dva pika (>= 55%)
  const h46Cards12 = [
    card('PIK', '7'), card('PIK', '8'), card('PIK', '10'),
    card('KARO', '9'),
    card('TREF', '7'), card('TREF', '10'), card('TREF', 'J'), card('TREF', 'Q'),
    card('HERC', 'J'), card('HERC', 'Q'), card('HERC', 'K'), card('HERC', 'A')
  ];
  for (let r = 0; r < 5; r++) {
    const m46 = makeMatch({ handNumber: 46 });
    const h46 = {
      phase: 'DISCARD', dealer: 0, forehand: 1, declarer: 0, turn: 0, currentBid: 4,
      isHandGame: false, isUnrefedPikTalon: false, talonRevealed: true,
      talon: [card('PIK', '10'), card('PIK', '7')], originalTalon: [card('PIK', '10'), card('PIK', '7')],
      bidHistory: [], callHistory: [], following: [true, false, false], activePlayers: [0, 1, 2],
      currentTrick: [], trickNumber: 1, tricksWon: [0, 0, 0], trickLog: [],
      playedCardIds: new Set(), voidSuits: Rules.createEmptyVoidSuits(),
      shownSuit: { 0: null, 1: null, 2: null }, hands: [h46Cards12.slice(), [], []]
    };
    api.setState(m46, h46, 'hard');
    const adv = api.runCoach();
    assert.ok(adv && adv.text.includes('Херц'), `Pokušaj #${r + 1}: Očekivan Herc, dobijeno: ${adv && adv.text}`);
    assert.ok(!adv.text.includes('Треф'), `Pokušaj #${r + 1}: Ne sme preporučiti Tref: ${adv.text}`);
    assert.equal(adv.recommendedCardIds.length, 2);
    assert.ok(adv.recommendedCardIds.every(id => id.startsWith('PIK_')), `Pokušaj #${r + 1}: Treba baciti dva pika, dobijeno ${adv.recommendedCardIds}`);
    assert.ok(!adv.recommendedCardIds.includes('KARO_9'), `Pokušaj #${r + 1}: Ne sme baciti 9♦`);
    const probMatch = adv.text.match(/пролаз (\d+)%/);
    assert.ok(probMatch && Number(probMatch[1]) >= 50, `Pokušaj #${r + 1}: Očekivan prolaz ≥50%, dobijeno: ${adv.text}`);
  }
  // botTakeTalonAndDeclare sa istih 12 karata (10 u ruci + 2 u talonu) bira HERC
  const m46Bot = makeMatch({ handNumber: 46 });
  const h46Bot = {
    phase: 'DISCARD', dealer: 1, forehand: 2, declarer: 1, turn: 1, currentBid: 4,
    isHandGame: false, isUnrefedPikTalon: false, talonRevealed: true,
    talon: [card('PIK', '10'), card('PIK', '7')], originalTalon: [card('PIK', '10'), card('PIK', '7')],
    bidHistory: [], callHistory: [], bubbles: ['', '', ''], following: [false, true, false], activePlayers: [0, 1, 2],
    currentTrick: [], trickNumber: 1, tricksWon: [0, 0, 0], trickLog: [],
    playedCardIds: new Set(), voidSuits: Rules.createEmptyVoidSuits(),
    shownSuit: { 0: null, 1: null, 2: null },
    hands: [[], h46Cards12.filter(c => c.id !== 'PIK_10' && c.id !== 'PIK_7'), []]
  };
  api.setState(m46Bot, h46Bot, 'hard');
  api.runBotTalon(1);
  assert.equal(api.getHand().gameType, 'HERC', `botTakeTalonAndDeclare treba da izabere HERC, dobijeno ${api.getHand().gameType}`);

  // 2) Ruka #42 regresija: singl adut J♣ i objašnjenje Savetnika
  const h42Ti = [
    card('PIK', '9'), card('PIK', 'K'),
    card('KARO', '8'), card('KARO', '10'), card('KARO', 'J'), card('KARO', 'A'),
    card('TREF', 'J'),
    card('HERC', '7'), card('HERC', '9'), card('HERC', 'K')
  ];
  const m42 = makeMatch({ handNumber: 42 });
  const h42 = {
    phase: 'PLAYING', dealer: 2, forehand: 0, declarer: 2, turn: 0, gameType: 'TREF',
    isHandGame: false, isUnrefedPikTalon: false, kontraFactor: 1, kontraGiver: null, inviter: null,
    originalTalon: [card('TREF', 'Q'), card('KARO', '9')], bidHistory: [], callHistory: [],
    following: [true, false, true], activePlayers: [0, 2], currentTrick: [],
    trickNumber: 1, tricksWon: [0, 0, 0], trickLog: [], playedCardIds: new Set(),
    voidSuits: Rules.createEmptyVoidSuits(), shownSuit: { 0: null, 1: null, 2: null },
    hands: [h42Ti, new Array(10).fill(card('PIK', '7')), new Array(10).fill(card('PIK', '7'))]
  };
  api.setState(m42, h42, 'hard');
  let sawSingletonTip = false;
  for (let i = 0; i < 5; i++) {
    const adv42 = api.runCoach();
    if (adv42 && adv42.recommendedCardId === 'TREF_J' && adv42.text.includes('Сингл адут (J♣)')) {
      sawSingletonTip = true;
      const engTip = api.toEng(adv42.text);
      assert.ok(engTip.includes('Singleton trump (J♣)'), engTip);
      assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(engTip), `Ostala ćirilica u ENG singl adut savetu: ${engTip}`);
      break;
    }
  }
  assert.equal(sawSingletonTip, true, 'Savetnik u Ruci #42 treba da preporuči J♣ uz objašnjenje Сингл адут (J♣)');

  // 3) Ubrzana igra između botova — izolacija u soloAssistConfig + funkcionalni test
  assert.equal('fastBotOnlyHands' in solo, true, 'fastBotOnlyHands mora biti u soloAssistConfig');
  assert.equal('fastBotOnlyHands' in display, false, 'fastBotOnlyHands NE sme biti u displayConfig');
  assert.equal('fastBotOnlyHands' in room, false, 'fastBotOnlyHands NE sme biti u roomConfig');

  const deck = Rules.SUITS.flatMap(s => Rules.RANKS.map(r => card(s, r)));
  const buildBotOnlyHand = () => ({
    phase: 'FOLLOW_STATEMENTS', dealer: 2, forehand: 0, declarer: 1, turn: 1, gameType: 'HERC',
    isHandGame: false, isUnrefedPikTalon: false, isRefeHand: false, contractValue: 4,
    kontraFactor: 1, kontraGiver: null, inviter: null, talonRevealed: true,
    originalTalon: deck.slice(30, 32), discarded: deck.slice(30, 32),
    bidHistory: [], callHistory: [], bubbles: ['', '', ''],
    following: [false, true, true], callDecisions: ['PASS', 'FOLLOW', 'FOLLOW'], callOrder: [2, 0], callIndex: 1,
    activePlayers: [1, 2], currentTrick: [], trickNumber: 1, tricksWon: [0, 0, 0],
    trickLog: [], trickResolving: false, playedCardIds: new Set(),
    voidSuits: Rules.createEmptyVoidSuits(), shownSuit: { 0: null, 1: null, 2: null },
    hands: [deck.slice(0, 10), deck.slice(10, 20), deck.slice(20, 30)],
    originalHands: [deck.slice(0, 10), deck.slice(10, 20), deck.slice(20, 30)]
  });

  // Kad je isključeno (podrazumevano), partija ostaje u PLAYING
  getEl('modal-settings').classList.add('hidden');
  getEl('btn-settings').click();
  assert.equal(getEl('cfg-fast-bot-hands').checked, false);
  const mOff = makeMatch({ handNumber: 3 });
  api.setState(mOff, buildBotOnlyHand(), 'hard');
  api.startPlay();
  assert.equal(api.getHand().phase, 'PLAYING', 'Kad je opcija isključena, ruka botova ostaje PLAYING');

  // Uključivanje preko Podešavanja
  getEl('cfg-bula').value = '100';
  getEl('cfg-refe').value = '2';
  getEl('cfg-talon-delay').value = 'manual';
  getEl('cfg-bid-history').checked = true;
  getEl('cfg-summary-history').checked = true;
  getEl('cfg-fast-bot-hands').checked = true;
  getEl('btn-save-settings').click();
  assert.equal(solo.fastBotOnlyHands, true, 'Podešavanje fastBotOnlyHands mora biti sačuvano');

  // Sinhroni završetak ruke između botova (< 200ms) sa prikazom izvornog deljenja
  const mFast = makeMatch({ handNumber: 4 });
  api.setState(mFast, buildBotOnlyHand(), 'hard');
  const t0 = Date.now();
  api.startPlay();
  const elapsed = Date.now() - t0;
  assert.equal(api.getHand().phase, 'DONE', 'Ubrzana ruka botova mora se završiti sinhrono u DONE');
  assert.ok(elapsed < 200, `Ubrzana Hard ruka mora biti < 200ms, trajala je ${elapsed}ms`);
  assert.equal(api.getMatch().history.length, 1);
  assert.ok(api.getMatch().history[0].trickLog.length >= 5 && api.getMatch().history[0].trickLog.length <= 10);
  const sum = api.getLastSummary();
  assert.ok(sum && sum.bodyHtml.includes('Изворно дељење'), 'Sažetak ubrzane ruke mora prikazati izvorno deljenje karata');

  // Kad korisnik učestvuje, opcija NE preskače ruku
  const mHuman = makeMatch({ handNumber: 5 });
  const hHuman = buildBotOnlyHand();
  hHuman.following = [true, true, false];
  api.setState(mHuman, hHuman, 'hard');
  api.startPlay();
  assert.equal(api.getHand().phase, 'PLAYING', 'Kad igrač učestvuje, fastBotOnlyHands NE sme da ubrza ruku');

  // 4) Potvrda za dugme Нова партија
  getEl('modal-confirm-new-match').classList.add('hidden');
  getEl('btn-new-match').click();
  assert.equal(getEl('modal-confirm-new-match').classList.contains('hidden'), false, 'Klik na Нова партија tokom aktivne partije mora otvoriti modal potvrde');
  assert.equal(api.getMatch().handNumber, 5, 'Aktivna partija NE sme biti obrisana pre potvrde');

  getEl('btn-cancel-new-match').click();
  assert.equal(getEl('modal-confirm-new-match').classList.contains('hidden'), true);
  assert.equal(api.getMatch().handNumber, 5, 'Odustani mora sačuvati aktivnu partiju');

  getEl('btn-new-match').click();
  getEl('btn-confirm-new-match').click();
  assert.equal(getEl('modal-confirm-new-match').classList.contains('hidden'), true);
  assert.equal(api.getMatch().handNumber, 1, 'Potvrda mora pokrenuti novu partiju od ruke #1');

  // Kada je partija već završena (match.over === true), resetuje odmah bez modala
  const mOver = makeMatch({ handNumber: 12, over: true });
  api.setState(mOver, { ...hHuman, phase: 'DONE' }, 'standard');
  getEl('modal-confirm-new-match').classList.add('hidden');
  getEl('btn-new-match').click();
  assert.equal(getEl('modal-confirm-new-match').classList.contains('hidden'), true, 'Završena partija ne treba modal potvrde');
  assert.equal(api.getMatch().handNumber, 1);

  // 5) ENG prevodi novih oznaka bez ćirilice
  for (const k of [
    '⚡ Убрзај игру између ботова (кад не учествујеш)',
    'Почети нову партију?',
    'Тренутна партија је у току — покретање нове партије ће обрисати актуелне буле, супе и историју ове партије.',
    'Одустани',
    'Да, нова партија'
  ]) {
    const tr = api.exactEng(k);
    assert.ok(tr && !/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(tr), `Neispravan ENG prevod za: ${k} -> ${tr}`);
  }
});

test('Regresija ruke #14: nedominirano odbacivanje (u adutu/Sansu nikad ne baca Q♦ dok čuva 9♦; obrnuto u Betlu)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const makeEl = () => ({
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty() {} }, dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { return c; }, textContent: '', innerHTML: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 412,
      AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t24 = {
      setState(m, h) {
        match = m; hand = h;
        soloAssistConfig.beginnerMode = true;
        coachCache = { key: '', value: null };
      },
      runCoach() { coachCache = { key: '', value: null }; return getBeginnerAdvice(); },
      bestDisc: (c12, g, tr) => mcBestDiscardForGame(c12, g, tr)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t24;

  // Ruka #14: 9♠ J♠ K♠ · 9♦ Q♦ A♦ · K♣ A♣ · 7♥ 10♥ K♥ A♥ (talon K♠ 10♥)
  const h14Cards12 = [
    card('PIK', '9'), card('PIK', 'J'), card('PIK', 'K'),
    card('KARO', '9'), card('KARO', 'Q'), card('KARO', 'A'),
    card('TREF', 'K'), card('TREF', 'A'),
    card('HERC', '7'), card('HERC', '10'), card('HERC', 'K'), card('HERC', 'A')
  ];
  for (let i = 0; i < 10; i++) {
    api.setState(makeMatch({ handNumber: 14 }), {
      phase: 'DISCARD', dealer: 0, forehand: 1, declarer: 0, turn: 0, currentBid: 2,
      isHandGame: false, isUnrefedPikTalon: false, talonRevealed: true,
      talon: [card('PIK', 'K'), card('HERC', '10')],
      originalTalon: [card('PIK', 'K'), card('HERC', '10')],
      bidHistory: [], callHistory: [], following: [true, false, false], activePlayers: [0, 1, 2],
      currentTrick: [], trickNumber: 1, tricksWon: [0, 0, 0], trickLog: [],
      playedCardIds: new Set(), voidSuits: Rules.createEmptyVoidSuits(),
      shownSuit: { 0: null, 1: null, 2: null }, hands: [h14Cards12.slice(), [], []]
    });
    const adv = api.runCoach();
    assert.ok(adv && adv.text.includes('Херц'), `Pokušaj #${i + 1}: Očekivan Herc, dobijeno: ${adv && adv.text}`);
    assert.ok(!adv.recommendedCardIds.includes('KARO_Q'), `Pokušaj #${i + 1}: NE sme preporučiti bacanje Q♦! Dobijeno ${adv.recommendedCardIds}`);
    assert.deepEqual(Array.from(adv.recommendedCardIds).sort(), ['KARO_9', 'PIK_9'],
      `Pokušaj #${i + 1}: Očekivano bacanje 9♠ i 9♦, dobijeno ${adv.recommendedCardIds}`);
  }

  // Opšta invarijanta dominacije: za sve adutske/Sans igre nikad ne baca jaču kartu boje ako čuva slabiju iz iste boje
  for (const g of ['PIK', 'KARO', 'HERC', 'TREF', 'SANS']) {
    const res = api.bestDisc(h14Cards12, g, 40);
    for (const d of res.disc2) {
      const lowerKept = res.kept10.some(k => k.suit === d.suit && k.value < d.value);
      assert.equal(lowerKept, false, `${g}: bačena ${d.id} dok je zadržana niža karta iste boje!`);
    }
  }
  // U Betlu obrnuto: nikad ne baca slabiju kartu boje ako čuva jaču iz iste boje
  const betlRes = api.bestDisc(h14Cards12, 'BETL', 40);
  for (const d of betlRes.disc2) {
    const higherKept = betlRes.kept10.some(k => k.suit === d.suit && k.value > d.value);
    assert.equal(higherKept, false, `BETL: bačena ${d.id} dok je zadržana viša karta iste boje!`);
  }
});

test('Igra u dvoje (Sam): Savetnik i bot NE šalju signale nepostojećem partneru i čuvaju K-x gardu', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const makeEl = () => ({
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty() {} }, dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { return c; }, textContent: '', innerHTML: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 412,
      AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t25 = {
      setState(m, h, diff) {
        match = m; hand = h;
        soloAssistConfig.botDifficulty = diff || 'standard';
        soloAssistConfig.beginnerMode = true;
        coachCache = { key: '', value: null };
      },
      getHand: () => hand,
      runCoach() { coachCache = { key: '', value: null }; return getBeginnerAdvice(); },
      runBotPlay: (p) => botPlayCard(p),
      toEng: (s) => cirToEng(s)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t25;

  const defCards = [
    card('PIK', '8'), card('PIK', 'K'), card('PIK', 'A'),
    card('HERC', '9'), card('HERC', 'K'),
    card('KARO', '10')
  ];
  const makeDiscardHand = (isTwoPlayer) => ({
    phase: 'PLAYING', dealer: 2, forehand: 0, declarer: 2, turn: 0, gameType: 'TREF',
    isHandGame: false, isUnrefedPikTalon: false, kontraFactor: 1, kontraGiver: null, inviter: null,
    originalTalon: [card('TREF', 'Q'), card('KARO', '7')], bidHistory: [], callHistory: [],
    bubbles: ['', '', ''], callOrder: [0, 1], callIndex: 1,
    callDecisions: isTwoPlayer ? ['FOLLOW', 'PASS', null] : ['FOLLOW', 'FOLLOW', null],
    following: isTwoPlayer ? [true, false, true] : [true, true, true],
    activePlayers: isTwoPlayer ? [0, 2] : [0, 1, 2],
    currentTrick: [{ player: 2, card: card('TREF', 'A') }],
    trickNumber: 5, tricksWon: [1, 0, 3], trickLog: [], trickResolving: false,
    playedCardIds: new Set(['TREF_A']), voidSuits: Rules.createEmptyVoidSuits(),
    shownSuit: { 0: null, 1: null, 2: null }, partnerExplainNote: '',
    hands: [defCards.slice(), [card('TREF', '7')], [card('TREF', 'K')]]
  });

  // 1) U dvoje (Sam): NE sme pominjati partnera ni bacati iz najjače boje (PIK_8) niti ogoljavati K♥ (HERC_9) -> baca KARO_10!
  api.setState(makeMatch({ handNumber: 20 }), makeDiscardHand(true), 'standard');
  const adv2p = api.runCoach();
  assert.equal(adv2p.recommendedCardId, 'KARO_10', `U dvoje treba baciti KARO_10 (čuva K♥-9 i A-K-8♠), dobijeno ${adv2p.recommendedCardId}`);
  assert.equal(adv2p.text.includes('партнер'), false, `U dvoje savet NE sme pominjati partnera: ${adv2p.text}`);
  assert.equal(adv2p.text.includes('Сигнал првог одбацивања'), false, `U dvoje NE sme slati signal prvog odbacivanja: ${adv2p.text}`);

  // 2) U troje (sa partnerom): signal prvog odbacivanja i dalje radi (baca PIK_8 da pokaže Pik!)
  api.setState(makeMatch({ handNumber: 20 }), makeDiscardHand(false), 'standard');
  const adv3p = api.runCoach();
  assert.equal(adv3p.recommendedCardId, 'PIK_8', `U troje treba pokazati najjaču boju (PIK_8), dobijeno ${adv3p.recommendedCardId}`);
  assert.ok(adv3p.text.includes('Сигнал првог одбацивања'), adv3p.text);

  // 3) Bot koji igra Sam (2 igrača) takođe NE šalje signal i čuva K♥-9 -> baca KARO_10 i shownSuit ostaje null
  const hBot2p = makeDiscardHand(true);
  hBot2p.declarer = 0;
  hBot2p.turn = 1;
  hBot2p.following = [true, true, false];
  hBot2p.activePlayers = [0, 1];
  hBot2p.currentTrick = [{ player: 0, card: card('TREF', 'A') }];
  hBot2p.hands = [[card('TREF', 'K')], defCards.slice(), [card('TREF', '7')]];
  api.setState(makeMatch({ handNumber: 21 }), hBot2p, 'standard');
  api.runBotPlay(1);
  assert.equal(api.getHand().currentTrick[1].card.id, 'KARO_10', 'Usamljeni bot treba da baci KARO_10 umesto signala iz PIK');
  assert.equal(api.getHand().shownSuit[1], null, 'shownSuit se NE beleži u ruci sa 2 igrača');

  // 4) KONTRA_ROUND kad si jedini pratilac (lone === true): Savetnik jasno prikazuje 2-igrača Sam statistiku + čist ENG prevod
  const loneHand = [
    card('PIK', 'A'), card('PIK', '8'),
    card('KARO', 'A'), card('KARO', '9'),
    card('TREF', '8'), card('TREF', '7'),
    card('HERC', '10'), card('HERC', '9'), card('HERC', '8'), card('HERC', '7')
  ];
  const hKontraLone = {
    phase: 'KONTRA_ROUND', dealer: 2, forehand: 0, declarer: 2, turn: 0, gameType: 'SANS',
    isHandGame: false, isUnrefedPikTalon: false, kontraFactor: 1, kontraGiver: null, inviter: null,
    originalTalon: [card('KARO', 'K'), card('KARO', '7')], bidHistory: [], callHistory: [],
    bubbles: ['', '', ''], callOrder: [0, 1], callIndex: 2,
    callDecisions: ['FOLLOW', 'PASS', null], following: [true, false, true], activePlayers: [0, 2],
    currentTrick: [], trickNumber: 1, tricksWon: [0, 0, 0], trickLog: [], trickResolving: false,
    playedCardIds: new Set(), voidSuits: Rules.createEmptyVoidSuits(),
    shownSuit: { 0: null, 1: null, 2: null }, partnerExplainNote: '',
    hands: [loneHand, [], []]
  };
  api.setState(makeMatch({ handNumber: 22 }), hKontraLone, 'standard');
  const advLone = api.runCoach();
  assert.ok(advLone.text.includes('Сам (2 играча):'), `Očekivan 2-igrača Sam prikaz, dobijeno: ${advLone.text}`);
  const advLoneEng = api.toEng(advLone.text);
  assert.ok(advLoneEng.includes('Solo (2 players):'), advLoneEng);
  assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(advLoneEng), `Ostala ćirilica u ENG 2p KONTRA_ROUND savetu: ${advLoneEng}`);

  // 5) OFFER_RESPONSE (TRICKS = 2): u dvoje prihvata (2 štiha = prolaz!), u troje odbija
  const hOffer2p = {
    ...makeDiscardHand(true),
    phase: 'OFFER_RESPONSE',
    turn: 0,
    offer: { type: 'TRICKS', targetTricks: 2, openCards: false, respondents: [0], respIndex: 0 }
  };
  api.setState(makeMatch({ handNumber: 23 }), hOffer2p, 'standard');
  const advOffer2p = api.runCoach();
  assert.ok(advOffer2p.text.includes('Прихватам'), `U dvoje ponuda od 2 štiha treba da se prihvati: ${advOffer2p.text}`);

  const hOffer3p = {
    ...makeDiscardHand(false),
    phase: 'OFFER_RESPONSE',
    turn: 0,
    offer: { type: 'TRICKS', targetTricks: 2, openCards: false, respondents: [0, 1], respIndex: 0 }
  };
  api.setState(makeMatch({ handNumber: 23 }), hOffer3p, 'standard');
  const advOffer3p = api.runCoach();
  assert.ok(advOffer3p.text.includes('Одбијам'), `U troje ponuda od 2 štiha treba da se odbije: ${advOffer3p.text}`);
});

test('3D mešanje/deljenje i ujednačene poleđine karata: displayConfig izolacija, CSS sinhronizacija, sw.js i ENG prevod', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const shuffleSrc = fs.readFileSync(path.join(__dirname, '..', 'preferans-shuffle.js'), 'utf8');
  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

  assert.ok(html.includes('"three": "https://cdn.jsdelivr.net/npm/three@'), 'index.html mora imati importmap za Three.js');
  assert.ok(shuffleSrc.includes('export function getCardBackDataUrl('), 'preferans-shuffle.js mora izvoziti getCardBackDataUrl');
  assert.ok(shuffleSrc.includes("const CCW_SEATS = ['south', 'east', 'west']"), 'preferans-shuffle.js mora deliti suprotno kazaljci na satu');
  assert.ok(swSrc.includes("'./preferans-shuffle.js'"), 'sw.js mora keširati ./preferans-shuffle.js za offline PWA rad');

  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const cssVars = {};
  const docDataset = {};
  const store = {
    srpski_preferans_display_cfg: JSON.stringify({ cardBackTheme: 'crimson', dealAnimation: 'fast' })
  };
  const makeEl = () => ({
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty(k, v) { cssVars[k] = v; }, backgroundImage: '' },
    dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { return c; }, textContent: '', innerHTML: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: {
        lang: 'sr',
        dataset: docDataset,
        style: { setProperty(k, v) { cssVars[k] = v; } }
      },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 1024,
      AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t26 = {
      getDisplay: () => ({ ...displayConfig }),
      getSolo: () => ({ ...soloAssistConfig }),
      applyTheme: (t) => applyCardBackTheme(t),
      initMatch: () => initMatch(),
      getHand: () => hand,
      getDealAnim: () => ({ ...dealAnimState }),
      toEng: (s) => cirToEng(s)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t26;

  // 1) displayConfig učitao crimson + fast; soloAssistConfig ostaje potpuno izolovan
  const disp = api.getDisplay();
  const solo = api.getSolo();
  assert.equal(disp.cardBackTheme, 'crimson');
  assert.equal(disp.dealAnimation, 'fast');
  assert.equal('cardBackTheme' in solo, false, 'cardBackTheme NE sme biti u soloAssistConfig');
  assert.equal('dealAnimation' in solo, false, 'dealAnimation NE sme biti u soloAssistConfig');

  // 2) applyCardBackTheme sinhronizuje data-card-back i --card-back-img za oba stila
  assert.equal(docDataset.cardBack, 'crimson');
  assert.ok(String(cssVars['--card-back-img'] || '').includes('%236b1424'), 'Crimson poleđina mora biti postavljena u --card-back-img');
  api.applyTheme('navy');
  assert.equal(docDataset.cardBack, 'navy');
  assert.ok(String(cssVars['--card-back-img'] || '').includes('%23173866'), 'Navy poleđina mora biti postavljena u --card-back-img');

  // 3) initMatch / startNewHand bez WebGL-a u VM-u radi glatko i odmah ulazi u BIDDING
  api.initMatch();
  assert.equal(api.getHand().phase, 'BIDDING');
  assert.equal(api.getDealAnim().active, false);

  // 4) Svi novi UI tekstovi imaju čist ENG prevod bez zaostale ćirilice
  const labels = [
    'Полеђина карата (сто и 3D дељење)',
    'Краљевско плава',
    'Бордо (златни оквир)',
    '3D анимација мешања и дељења',
    'Пуна (1.0×)',
    'Брза (1.65×)',
    'Искључена (тренутно)',
    'Мешање и дељење карата... (кликни или Space за прескакање)'
  ];
  for (const lbl of labels) {
    const eng = api.toEng(lbl);
    assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(eng), `Ostala ćirilica u ENG prevodu za "${lbl}": ${eng}`);
  }
});

test('Srednjovekovne dvorske karte (Lazar, Milica, Obilić): WebP fajlovi, createCardEl, displayConfig izolacija i sw.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

  for (const fname of ['k.webp', 'q.webp', 'j.webp']) {
    const fp = path.join(__dirname, '..', 'assets', 'cards', fname);
    assert.ok(fs.existsSync(fp), `Nedostaje optimizovana ilustracija assets/cards/${fname}`);
    const sz = fs.statSync(fp).size;
    assert.ok(sz > 5000 && sz < 80000, `assets/cards/${fname} treba da bude lagani WebP (dobijeno ${sz} B)`);
    assert.ok(swSrc.includes(`./assets/cards/${fname}`), `sw.js mora keširati ./assets/cards/${fname}`);
  }

  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const makeEl = () => {
    const classes = new Set();
    return {
      className: '',
      classList: {
        add(...cs) { cs.forEach(c => classes.add(c)); },
        remove(...cs) { cs.forEach(c => classes.delete(c)); },
        toggle(c, f) { if (f === undefined) { if (classes.has(c)) { classes.delete(c); return false; } classes.add(c); return true; } if (f) classes.add(c); else classes.delete(c); return Boolean(f); },
        contains: (c) => classes.has(c)
      },
      style: { setProperty() {}, backgroundImage: '' },
      dataset: {}, children: [], options: [],
      addEventListener() {}, setAttribute() {}, getAttribute: () => null,
      querySelectorAll: () => [], querySelector: () => null, closest: () => null,
      appendChild(c) { return c; }, textContent: '', innerHTML: '', title: '', value: '', checked: false
    };
  };
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', dataset: {}, style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 412,
      AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t27 = {
      getDisplay: () => ({ ...displayConfig }),
      getSolo: () => ({ ...soloAssistConfig }),
      setFaceStyle: (s) => { displayConfig.cardFaceStyle = s; },
      makeCard: (c) => createCardEl(c),
      toEng: (s) => cirToEng(s)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t27;

  // 1) Podrazumevano medieval u displayConfig, potpuno izolovano od soloAssistConfig
  assert.equal(api.getDisplay().cardFaceStyle, 'medieval');
  assert.equal('cardFaceStyle' in api.getSolo(), false, 'cardFaceStyle NE sme biti u soloAssistConfig');

  // 2) Medieval mod renderuje portrete za K/Q/J, zlatni okvir za A i čiste pip-ove za 7..10
  const kEl = api.makeCard(card('HERC', 'K'));
  const qEl = api.makeCard(card('PIK', 'Q'));
  const jEl = api.makeCard(card('KARO', 'J'));
  const aEl = api.makeCard(card('TREF', 'A'));
  const tenEl = api.makeCard(card('HERC', '10'));
  assert.ok(kEl.classList.contains('medieval-court') && kEl.innerHTML.includes('./assets/cards/k.webp'), 'K mora prikazati k.webp portret');
  assert.ok(kEl.title.includes('Цар Лазар'), kEl.title);
  assert.ok(qEl.innerHTML.includes('./assets/cards/q.webp') && qEl.title.includes('Царица Милица'), qEl.title);
  assert.ok(jEl.innerHTML.includes('./assets/cards/j.webp') && jEl.title.includes('Милош Обилић'), jEl.title);
  assert.ok(aEl.innerHTML.includes('ace-ornate-frame'), 'A u medieval modu treba da ima diskretan zlatni okvir');
  assert.ok(!tenEl.innerHTML.includes('court-art-img') && !tenEl.innerHTML.includes('ace-ornate-frame'), '10 ostaje čista');

  // 3) Classic mod vraća klasičan krupan znak bez slika
  api.setFaceStyle('classic');
  const kClassic = api.makeCard(card('HERC', 'K'));
  assert.equal(kClassic.classList.contains('medieval-court'), false);
  assert.equal(kClassic.innerHTML.includes('court-art-img'), false);

  // 4) ENG prevodi bez zaostale ćirilice
  for (const s of [
    'Изглед карата (лице)',
    'Српски средњи век (Лазар, Милица, Обилић)',
    'Класичне (крупни знаци)',
    'K Херц ♥ — Цар Лазар',
    'Q Пик ♠ — Царица Милица',
    'J Каро ♦ — Милош Обилић'
  ]) {
    const eng = api.toEng(s);
    assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(eng), `Ostala ćirilica u ENG prevodu za "${s}": ${eng}`);
  }
});

test('Ruka #28 (7 karoa iz ruke -> Igra) i strukturisan pregledan Savetnik (actionLabel + označavanje dugmeta)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const makeEl = () => ({
    className: '',
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty() {}, backgroundImage: '' },
    dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { this.children.push(c); return c; },
    textContent: '', innerHTML: '', title: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', dataset: {}, style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 412,
      AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t28 = {
      setState(m, h) {
        match = m; hand = h;
        soloAssistConfig.beginnerMode = true;
        soloAssistConfig.botDifficulty = 'standard';
        coachCache = { key: '', value: null };
      },
      runCoach() { coachCache = { key: '', value: null }; return getBeginnerAdvice(); },
      runBotBid: (p) => botBid(p),
      getHand: () => hand,
      toEng: (s) => cirToEng(s),
      fmtSuit: (s) => formatSuitHtml(s)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t28;

  // Ruka #28 iz skrinšota: 8♠, 7♦ 8♦ 9♦ J♦ Q♦ K♦ A♦, 10♣ K♣
  const hand28 = [
    card('PIK', '8'),
    card('KARO', '7'), card('KARO', '8'), card('KARO', '9'),
    card('KARO', 'J'), card('KARO', 'Q'), card('KARO', 'K'), card('KARO', 'A'),
    card('TREF', '10'), card('TREF', 'K')
  ];
  const makeBidHand = (hasFirstWord0, turnSeat = 0) => ({
    phase: 'BIDDING', dealer: 0, forehand: 1, declarer: null, turn: turnSeat,
    gameType: null, isHandGame: false, isUnrefedPikTalon: false,
    passedBid: [false, false, false], hasSpokenRegular: [false, false, false],
    hasFirstWord: [hasFirstWord0, false, false],
    currentBid: 0, highestBidder: null, bidHistory: [], callHistory: [],
    prijavaMode: false, prijavaLevel: 0, prijavaLeader: null, prijavaIgraPlayers: [],
    prijavaSuitIndex: 0, prijavaBestSuit: null, prijavaSuitWinner: null,
    bubbles: ['', '', ''], talon: [card('HERC', '7'), card('HERC', '8')],
    originalTalon: [card('HERC', '7'), card('HERC', '8')], talonRevealed: false,
    callOrder: [], callIndex: 0, following: [false, false, false], callDecisions: [null, null, null],
    inviter: null, kontraFactor: 1, kontraGiver: null, activePlayers: [],
    currentTrick: [], trickNumber: 1, tricksWon: [0, 0, 0], trickLog: [], trickResolving: false,
    playedCardIds: new Set(), voidSuits: Rules.createEmptyVoidSuits(),
    hands: turnSeat === 0 ? [hand28.slice(), [], []] : [[], hand28.slice(), []]
  });

  // 1) Na prvoj reči (Ruka #28): Savetnik MORA preporučiti IGRA (Karo ♦) sa jasnim badge-om i recommendedActionId === 'IGRA'
  api.setState(makeMatch({ handNumber: 28 }), makeBidHand(false, 0));
  const advHand28 = api.runCoach();
  assert.equal(advHand28.recommendedActionId, 'IGRA', `Ruka #28 treba da preporuči IGRA, dobijeno: ${advHand28.recommendedActionId} / ${advHand28.actionLabel}`);
  assert.equal(advHand28.actionLabel, 'САВЕТ: ИГРА (КАРО ♦)', advHand28.actionLabel);
  assert.equal(advHand28.actionTone, 'violet');

  // 2) Ako je prva reč već prošla (hasFirstWord[0] === true), Igra više nije dozvoljena -> preporučuje 2
  api.setState(makeMatch({ handNumber: 28 }), makeBidHand(true, 0));
  const advAfterFirst = api.runCoach();
  assert.equal(advAfterFirst.recommendedActionId, 'BID_2', `Posle prve reči treba BID_2, dobijeno: ${advAfterFirst.recommendedActionId}`);
  assert.equal(advAfterFirst.actionLabel, 'САВЕТ: 2');

  // 3) Bot sa istom rukom (#28) na prvoj reči takođe prijavljuje IGRA
  api.setState(makeMatch({ handNumber: 28 }), makeBidHand(false, 1));
  api.runBotBid(1);
  assert.equal(api.getHand().prijavaMode, true, 'Bot sa 7 karoa na prvoj reči treba da otvori prijavaMode (IGRA)');
  assert.equal(api.getHand().prijavaLevel, 1);

  // 4) Slaba ruka (bez istinite boje, Betla ili Sansa) daje jasan badge САВЕТ: ДАЉЕ + jasna 3 uslova u istoj boji bez suvišnog "Препорука:"
  const weakHand = [
    card('PIK', '10'), card('PIK', 'J'),
    card('KARO', '9'), card('KARO', 'J'), card('KARO', 'K'),
    card('HERC', '10'), card('HERC', 'J'), card('HERC', 'Q'),
    card('TREF', '10'), card('TREF', 'K')
  ];
  const hWeak = makeBidHand(false, 0);
  hWeak.hands[0] = weakHand;
  api.setState(makeMatch({ handNumber: 29 }), hWeak);
  const advWeak = api.runCoach();
  assert.equal(advWeak.actionLabel, 'САВЕТ: ДАЉЕ');
  assert.equal(advWeak.recommendedActionId, 'PASS');
  assert.ok(advWeak.text.includes('У истој боји треба ти:'), advWeak.text);
  assert.ok(advWeak.text.includes('5+ карата'), advWeak.text);
  assert.ok(advWeak.text.includes('4 слабије карте уз јака појачања са стране'), advWeak.text);
  assert.equal(advWeak.text.includes('Препорука:'), false, `Bez suvišnog ponavljanja "Препорука:": ${advWeak.text}`);
  const advWeakEng = api.toEng(advWeak.text);
  assert.ok(advWeakEng.includes('In the same suit you need:') && advWeakEng.includes('4 weaker cards'), advWeakEng);
  assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(advWeakEng), `Ostala ćirilica u ENG prevodu za advWeak: ${advWeakEng}`);

  // 4b) Čist Betl iz ruke (sve boje počinju od 7, najviše 1 rupa) -> preporučuje БЕТЛ (ИЗ РУКЕ)!
  const cleanBetlHand = [
    card('PIK', '7'), card('PIK', '8'), card('PIK', '9'),
    card('KARO', '7'), card('KARO', '8'), card('KARO', '9'),
    card('HERC', '7'), card('HERC', '8'),
    card('TREF', '7'), card('TREF', '9')
  ];
  const hCleanBetl = makeBidHand(false, 0);
  hCleanBetl.hands[0] = cleanBetlHand;
  api.setState(makeMatch({ handNumber: 30 }), hCleanBetl);
  const advBetl = api.runCoach();
  assert.equal(advBetl.actionLabel, 'САВЕТ: БЕТЛ (ИЗ РУКЕ)');
  assert.equal(advBetl.recommendedActionId, 'PRIJAVA_BETL');

  // 5) Svi novi САВЕТ bedževi i skraćeni tekstovi Savetnika prevode se na ENG bez ostataka ćirilice
  const engChecks = [
    advHand28.actionLabel,
    advHand28.text,
    advWeak.text,
    'Истинита лицитација (Херц ♥, ~6.4 шт., пролаз 72%) — имаш предност на 4.',
    'Истинита лицитација (Херц ♥, ~6.4 шт., пролаз 72%). Правило: никад не прелази вредност боје коју стварно имаш.',
    'Избор боје за Игру: Херц ♥ (~6.8 шт., пролаз 78%).',
    'Немаш јачу истиниту боју од већ пријављене.',
    'Одбацивање за Каро ♦ (~6.9 шт., пролаз 81%): карте су означене зелено — чуваш адуте и кечеве, а чистиш слабе/кратке споредне боје да би могао да сечеш.',
    'Објава игре: Херц ♥ (~6.8 шт., процена пролаза 78%).',
    'Симулација пролаза под контром: 84% (~7.4 шт.).',
    'Симулација: ~4.2 шт. до краја.',
    'Процена понуде: понуда ти одговара („Прихватам“).',
    'Процена понуде: понуда ти не одговара („Одбијам“ — играј даље).',
    'Пријављена је игра без талона — без сигурних 6+ штихова у руци не улази.',
    'Пријављена је јака игра без талона — без јаче руке прескочи.',
    'САВЕТ: ДАЉЕ',
    'САВЕТ: 2',
    'САВЕТ: МОЈЕ (3)',
    'САВЕТ: БЕТЛ (ИЗ РУКЕ)',
    'САВЕТ: САНС (ИЗ РУКЕ)',
    'САВЕТ: ИЗБАЦИ 9♠ и 9♦',
    'САВЕТ: ОБЈАВИ ХЕРЦ ♥',
    'САВЕТ: ОДИГРАЈ K♥',
    'САВЕТ: ПРАТИМ',
    'САВЕТ: НЕ ПРАТИМ',
    'САВЕТ: САМ',
    'САВЕТ: ЗОВЕМ',
    'САВЕТ: КОНТРА (×2)',
    'САВЕТ: РЕКОНТРА (×4)',
    'САВЕТ: ПРИХВАТАМ',
    'САВЕТ: ОДБИЈАМ'
  ];
  for (const s of engChecks) {
    const eng = api.toEng(s);
    assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(eng), `Ostala ćirilica u ENG prevodu za "${s}": ${eng}`);
  }

  // 6) formatSuitHtml boji ♦/♥ crveno, a ♠/♣ crno (i kao karte 10♦/9♥/K♠ i kao samostalne znakove ♣)
  const badgeHtml = api.fmtSuit('SAVET: IZBACI 10♦ i 9♥');
  assert.ok(badgeHtml.includes('<span class="coach-suit-chip red">10♦</span>'), badgeHtml);
  assert.ok(badgeHtml.includes('<span class="coach-suit-chip red">9♥</span>'), badgeHtml);
  const textHtml = api.fmtSuit('Odbacivanje za Tref ♣: izbaci K♠ i 9♥');
  assert.ok(textHtml.includes('<span class="coach-suit-chip black">♣</span>'), textHtml);
  assert.ok(textHtml.includes('<span class="coach-suit-chip black">K♠</span>'), textHtml);
  assert.ok(textHtml.includes('<span class="coach-suit-chip red">9♥</span>'), textHtml);
});

test('Ruka #34 (doslednost Savetnika kroz licitaciju): hand.coachBidPlan sprečava flip-flop između 2, Moje (3) i Moje (4)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const makeEl = () => ({
    className: '',
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty() {}, backgroundImage: '' },
    dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { this.children.push(c); return c; },
    textContent: '', innerHTML: '', title: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', dataset: {}, style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 412,
      AudioContext: null, webkitAudioContext: null
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t29 = {
      setState(m, h) {
        match = m; hand = h;
        soloAssistConfig.beginnerMode = true;
        coachCache = { key: '', value: null };
      },
      runCoach() { coachCache = { key: '', value: null }; return getBeginnerAdvice(); },
      getHand: () => hand
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t29;

  // Ruka #34 iz skrinšota: 8♠ 10♠ Q♠, A♦, 7♣ 8♣, 9♥ J♥ Q♥ A♥ (granični Herc 4)
  const hand34 = [
    card('PIK', '8'), card('PIK', '10'), card('PIK', 'Q'),
    card('KARO', 'A'),
    card('TREF', '7'), card('TREF', '8'),
    card('HERC', '9'), card('HERC', 'J'), card('HERC', 'Q'), card('HERC', 'A')
  ];

  // Testiraj 10 nezavisnih ruku: jednom kad Savetnik izračuna plan za ruku,
  // NIKADA ne sme da protivreči sam sebi između 2 -> Moje (3) -> Moje (4)!
  for (let trial = 0; trial < 10; trial++) {
    const h = {
      phase: 'BIDDING', dealer: 2, forehand: 0, declarer: null, turn: 0,
      gameType: null, isHandGame: false, isUnrefedPikTalon: false,
      passedBid: [false, false, false], hasSpokenRegular: [false, false, false],
      hasFirstWord: [false, false, false],
      currentBid: 0, highestBidder: null, bidHistory: [], callHistory: [],
      prijavaMode: false, prijavaLevel: 0, prijavaLeader: null, prijavaIgraPlayers: [],
      prijavaSuitIndex: 0, prijavaBestSuit: null, prijavaSuitWinner: null,
      bubbles: ['', '', ''], talon: [card('KARO', '7'), card('KARO', '8')],
      originalTalon: [card('KARO', '7'), card('KARO', '8')], talonRevealed: false,
      callOrder: [], callIndex: 0, following: [false, false, false], callDecisions: [null, null, null],
      inviter: null, kontraFactor: 1, kontraGiver: null, activePlayers: [],
      currentTrick: [], trickNumber: 1, tricksWon: [0, 0, 0], trickLog: [], trickResolving: false,
      playedCardIds: new Set(), voidSuits: Rules.createEmptyVoidSuits(),
      hands: [hand34.slice(), [], []]
    };
    api.setState(makeMatch({ handNumber: 34 + trial }), h);

    // Krug 1: otvaranje (currentBid = 0)
    const a1 = api.runCoach();
    assert.ok(api.getHand().coachBidPlan, 'hand.coachBidPlan mora biti sačuvan posle prve procene');
    const savedWinProb = api.getHand().coachBidPlan.best.winProb;

    // Krug 2: Milan licitirao 3, Jovan Dalje -> Ti imaš prednost za Moje (3)
    h.hasFirstWord = [true, true, true];
    h.hasSpokenRegular = [true, true, false];
    h.passedBid = [false, false, true];
    h.currentBid = 3;
    h.highestBidder = 1;
    const a2 = api.runCoach();

    // Krug 3: Milan licitirao 4 -> Ti imaš prednost za Moje (4)
    h.currentBid = 4;
    h.highestBidder = 1;
    const a3 = api.runCoach();

    assert.equal(api.getHand().coachBidPlan.best.winProb, savedWinProb, 'coachBidPlan NE sme da se menja tokom iste licitacije');
    if (a1.recommendedActionId === 'BID_2') {
      assert.equal(a2.recommendedActionId, 'HOLD', `Krug 2: posle saveta 2 mora savetovati Moje (3), dobijeno ${a2.recommendedActionId}`);
      assert.equal(a3.recommendedActionId, 'HOLD', `Krug 3: posle saveta 2 i Moje (3) mora dosledno savetovati Moje (4), dobijeno ${a3.recommendedActionId}`);
    } else if (a1.recommendedActionId === 'PASS') {
      assert.equal(a2.recommendedActionId, 'PASS');
      assert.equal(a3.recommendedActionId, 'PASS');
    }

    // Krug 4: Milan licitirao 5 (prelazi vrednost Herca = 4) -> uvek prelazi na ДАЉЕ!
    h.currentBid = 5;
    h.highestBidder = 1;
    const a4 = api.runCoach();
    assert.equal(a4.recommendedActionId, 'PASS', 'Na 5 (iznad Herca 4) Savetnik mora reći ДАЉЕ');
    assert.equal(a4.actionLabel, 'САВЕТ: ДАЉЕ');
  }
});

test('Istorija ruku (površna i detaljna): prikaz pada pratioca za nove i istorijske partije + ENG prevod', () => {
  // 1) Retroaktivna rekonstrukcija na starim zapisima (bez fallenDefenders i gameType)
  // a) 2 igrača (Sam): pratilac uzeo samo 1 štih -> pao!
  assert.deepEqual(
    Rules.getHistoryFallenDefenders({
      handNumber: 1, allPass: false, noPlay: false, declarer: 0, gameName: 'Херц ♥',
      v: 8, followers: [1], inviter: null, kontraFactor: 1, kontraGiver: null,
      tricksWon: [9, 1, 0], declPassed: true
    }),
    [1]
  );

  // b) 3 igrača normalno: odigravač 7 štihova, pratioci zajedno 3 (Jovan 2, Milan 1) -> pada samo Milan (1)!
  assert.deepEqual(
    Rules.getHistoryFallenDefenders({
      handNumber: 2, allPass: false, noPlay: false, declarer: 0, gameName: 'Каро ♦',
      v: 6, followers: [1, 2], inviter: null, kontraFactor: 1, kontraGiver: null,
      tricksWon: [7, 1, 2], declPassed: true
    }),
    [1]
  );

  // c) 3 igrača Zovem: pozivač je Jovan (2), pratioci ukupno 3 štiha (Jovan 2, Milan 1) -> pada samo pozivač Jovan (2)!
  assert.deepEqual(
    Rules.getHistoryFallenDefenders({
      handNumber: 3, allPass: false, noPlay: false, declarer: 0, gameName: 'Треф ♣',
      v: 10, followers: [1, 2], inviter: 2, kontraFactor: 1, kontraGiver: null,
      tricksWon: [7, 1, 2], declPassed: true
    }),
    [2]
  );

  // d) Kontra na Betlu: odigravač prošao (0 štihova) -> pada davalac kontre!
  assert.deepEqual(
    Rules.getHistoryFallenDefenders({
      handNumber: 4, allPass: false, noPlay: false, declarer: 0, gameName: 'Бетл',
      v: 24, followers: [1, 2], inviter: null, kontraFactor: 2, kontraGiver: 1,
      tricksWon: [0, 6, 4], declPassed: true
    }),
    [1]
  );

  // e) Betl bez kontre: odigravač prošao -> nijedan pratilac ne pada!
  assert.deepEqual(
    Rules.getHistoryFallenDefenders({
      handNumber: 5, allPass: false, noPlay: false, declarer: 0, gameName: 'Бетл',
      v: 12, followers: [1, 2], inviter: null, kontraFactor: 1, kontraGiver: null,
      tricksWon: [0, 5, 5], declPassed: true
    }),
    []
  );

  // f) Eksplicitno sačuvan fallenDefenders niz ima prednost
  assert.deepEqual(
    Rules.getHistoryFallenDefenders({
      handNumber: 6, allPass: false, noPlay: false, fallenDefenders: [0, 2]
    }),
    [0, 2]
  );

  // 2) Provera ENG prevoda za nove linije pada pratioca u index.html
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('Rules.getHistoryFallenDefenders(item)'), 'renderScoreboard mora koristiti Rules.getHistoryFallenDefenders');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const makeEl = () => ({
    className: '',
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty() {}, backgroundImage: '' },
    dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { return c; }, textContent: '', innerHTML: '', title: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', dataset: {}, style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: { PreferansRules: Rules, addEventListener() {}, innerWidth: 412, AudioContext: null, webkitAudioContext: null }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + 'globalThis.__t30Eng = (s) => cirToEng(s);' + mainScript.slice(lastIifeIdx), sandbox);

  for (const line of [
    'Пад: Милан',
    'Пад пратиоца: Милан (контра, +12 б.)',
    'Пад пратиоца: Јован (звао, +8 б.) • преузео Ти',
    'Пад пратилаца: Јован, Милан (пратилац, +6 б.)'
  ]) {
    const eng = sandbox.__t30Eng(line);
    assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(eng), `Ostala ćirilica u ENG prevodu za "${line}": ${eng}`);
  }
});

test('Android APK omotač: AndroidTTS most (glasovi, govor, stop) i offline syncWebAssets konfiguracija', () => {
  const androidGradle = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'build.gradle'), 'utf8');
  const manifestXml = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const mainJava = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'com', 'selthofer', 'srpskipreferans', 'MainActivity.java'), 'utf8');

  assert.ok(androidGradle.includes('syncWebAssets'), 'android/app/build.gradle mora imati syncWebAssets zadatak');
  assert.ok(androidGradle.includes('./vendor/three.module.min.js'), 'android build mora preusmeriti Three.js na lokalni offline vendor');
  assert.ok(androidGradle.includes('./vendor/tailwindcss-3.4.17.js'), 'android build mora preusmeriti Tailwind na lokalni offline vendor');
  assert.ok(manifestXml.includes('android.intent.action.TTS_SERVICE'), 'AndroidManifest.xml mora deklarisati TTS_SERVICE query za Android 11+');
  assert.ok(mainJava.includes('WebViewAssetLoader'), 'MainActivity mora koristiti WebViewAssetLoader za ES module i localStorage');
  assert.ok(mainJava.includes('"AndroidTTS"'), 'MainActivity mora izložiti AndroidTTS JavascriptInterface');

  // Testiranje AndroidTTS mosta unutar index.html (bez Web Speech API-ja)
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const calls = { speak: [], stop: 0 };
  const fakeVoices = [
    { name: 'sr-rs-x-srb-local (offline)', voiceURI: 'sr-rs-x-srb-local', lang: 'sr-RS', default: true },
    { name: 'hr-hr-x-hrv-local (offline)', voiceURI: 'hr-hr-x-hrv-local', lang: 'hr-HR', default: false },
    { name: 'bs-ba-x-bos-local (offline)', voiceURI: 'bs-ba-x-bos-local', lang: 'bs-BA', default: false }
  ];
  const makeEl = () => ({
    className: '',
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty() {}, backgroundImage: '' },
    dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { return c; }, textContent: '', innerHTML: '', title: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', dataset: {}, style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: {
      PreferansRules: Rules, addEventListener() {}, innerWidth: 412,
      location: { protocol: 'https:', hostname: 'appassets.androidplatform.net' },
      AudioContext: null, webkitAudioContext: null,
      AndroidTTS: {
        isReady: () => true,
        getVoicesJson: () => JSON.stringify(fakeVoices),
        speak: (text, lang, voiceURI, pitch, rate, interrupt) => {
          calls.speak.push({ text, lang, voiceURI, pitch, rate, interrupt });
          return true;
        },
        stop: () => { calls.stop++; }
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t31 = {
      hasSpeech: () => hasSpeechSupport(),
      syncVoices: () => syncAvailableVoices(),
      speak: (seat, txt, opts) => speakPlayerAction(seat, txt, opts),
      cancel: () => cancelVoiceQueue()
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t31;

  assert.equal(api.hasSpeech(), true, 'hasSpeechSupport mora biti true kada postoji AndroidTTS');
  assert.equal(api.syncVoices().length, 3, 'syncAvailableVoices mora učitati glasove iz AndroidTTS.getVoicesJson()');
  assert.equal(typeof sandbox.window.__onAndroidTtsReady, 'function', 'window.__onAndroidTtsReady callback mora postojati');

  const ok = api.speak(1, 'Moje četiri', { force: true, interrupt: true });
  assert.equal(ok, true, 'speakPlayerAction mora uspeti preko AndroidTTS');
  assert.equal(calls.speak.length, 1);
  assert.equal(calls.speak[0].text, 'Moje četiri');
  assert.equal(calls.speak[0].lang, 'hr-HR');
  assert.equal(calls.speak[0].voiceURI, 'hr-hr-x-hrv-local');
  assert.equal(calls.speak[0].interrupt, true);

  api.cancel();
  assert.equal(calls.stop, 1, 'cancelVoiceQueue mora pozvati AndroidTTS.stop()');
});

test('Auto-sklanjanje licitacije iza dugmeta "📋 Лицитација" na prvu bačenu kartu + popup modal i ENG prevod', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('id="btn-bid-history-popup"'), 'Nedostaje dugme #btn-bid-history-popup');
  assert.ok(html.includes('id="modal-bid-history"'), 'Nedostaje popup modal #modal-bid-history');
  assert.ok(html.includes('id="btn-ok-bid-history"'), 'Nedostaje dugme "Затвори и настави" u modalu');

  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const mainScript = scripts[scripts.length - 1][1];
  const makeEl = () => ({
    className: '',
    classList: { add() {}, remove() {}, toggle() { return false; }, contains: () => false },
    style: { setProperty() {}, backgroundImage: '' },
    dataset: {}, children: [], options: [],
    addEventListener() {}, setAttribute() {}, getAttribute: () => null,
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    appendChild(c) { return c; }, textContent: '', innerHTML: '', title: '', value: '', checked: false
  });
  const sandbox = {
    console, Math, Date, Set, Map, Array, Object, JSON, Number, String, Boolean, RegExp,
    parseInt, parseFloat, isNaN,
    setTimeout: () => 0, clearTimeout: () => {},
    PreferansRules: Rules,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: {
      title: 'Српски Преферанс',
      documentElement: { lang: 'sr', dataset: {}, style: { setProperty() {} } },
      body: makeEl(), getElementById: () => makeEl(), querySelector: () => makeEl(),
      querySelectorAll: () => [], createElement: () => makeEl(),
      createTreeWalker: () => ({ nextNode: () => null }), addEventListener() {}
    },
    window: { PreferansRules: Rules, addEventListener() {}, innerWidth: 412, innerHeight: 690, AudioContext: null, webkitAudioContext: null }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const hook = `
    globalThis.__t32 = {
      setHand: (h) => { hand = h; },
      isCollapsed: () => isBidHistoryAutoCollapsed(),
      buildHtml: (m) => buildBidHistoryHtml(m),
      toEng: (s) => cirToEng(s)
    };
  `;
  const lastIifeIdx = mainScript.lastIndexOf('})();');
  vm.runInContext(mainScript.slice(0, lastIifeIdx) + hook + mainScript.slice(lastIifeIdx), sandbox);
  const api = sandbox.__t32;

  const baseHand = {
    phase: 'BIDDING', trickNumber: 1, currentTrick: [],
    talonRevealed: true, isHandGame: false,
    originalTalon: [card('KARO', 'K'), card('PIK', 'J')],
    bidHistory: [{ player: 1, text: '2', type: 'bid' }, { player: 2, text: '3', type: 'bid' }],
    callHistory: [{ player: 2, text: 'Контракт: Треф ♣', type: 'contract' }, { player: 0, text: 'Пратим', type: 'follow' }]
  };
  // 1) Tokom BIDDING i pre prve karte u 1. štihu ostaje inline (nije sklopljeno)
  api.setHand({ ...baseHand, phase: 'BIDDING' });
  assert.equal(api.isCollapsed(), false);
  api.setHand({ ...baseHand, phase: 'PLAYING', trickNumber: 1, currentTrick: [] });
  assert.equal(api.isCollapsed(), false, 'Pre prve bačene karte u 1. štihu istorija još ostaje vidljiva');

  // 2) Čim se baci prva karta (currentTrick.length > 0) ili od 2. štiha nadalje -> automatski se sklanja iza dugmeta!
  api.setHand({ ...baseHand, phase: 'PLAYING', trickNumber: 1, currentTrick: [{ player: 2, card: card('HERC', 'Q') }] });
  assert.equal(api.isCollapsed(), true, 'Čim padne prva karta, licitacija se automatski sklanja iza dugmeta');
  api.setHand({ ...baseHand, phase: 'PLAYING', trickNumber: 2, currentTrick: [] });
  assert.equal(api.isCollapsed(), true, 'Od 2. štiha nadalje licitacija ostaje iza dugmeta');

  // 3) Modal HTML sadrži licitaciju, talon i dolazak
  const modalHtml = api.buildHtml(true);
  assert.ok(modalHtml.includes('Ток лицитације') && modalHtml.includes('Долазак и контра'), modalHtml);
  assert.ok(modalHtml.includes('K♦') && modalHtml.includes('J♠'), modalHtml);

  // 4) Svi novi tekstovi imaju čist ENG prevod bez ćirilice
  for (const s of [
    '📋 Лицитација',
    '📋 Историја лицитације и доласка',
    'Ток лицитације',
    'Долазак и контра',
    'Затвори и настави',
    'Нема записане лицитације за ову руку.'
  ]) {
    const eng = api.toEng(s);
    assert.ok(!/[А-Яа-яЂђЈјЉљЊњЋћЏџ]/.test(eng), `Ostala ćirilica u ENG prevodu za "${s}": ${eng}`);
  }
});

console.log(`\nRezultat: ${passed} prošlo, ${failed} palo.\n`);
if (failed > 0) process.exit(1);
