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

console.log(`\nRezultat: ${passed} prošlo, ${failed} palo.\n`);
if (failed > 0) process.exit(1);
