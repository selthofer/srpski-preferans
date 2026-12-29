/**
 * shared/rules.js — Čista logika pravila i obračuna za Srpski Preferans
 * Jedini izvor pravila:
 *   - https://www.ipref.com/pravila-preferansa.html
 *   - https://www.ipref.com/pravila-sudjenja.html (sekcija Dodatak)
 *
 * Univerzalni modul bez zavisnosti:
 *   - U pregledaču: izlaže globalThis.PreferansRules
 *   - U Node.js (testovi i budući server): module.exports
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.PreferansRules = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  // =========================================================================
  // 1. CONSTANTS (STRICTLY PER https://www.ipref.com/pravila-preferansa.html)
  // =========================================================================
  const SUITS = ['PIK', 'KARO', 'HERC', 'TREF'];
  const SUIT_META = {
    PIK:  { symbol: '♠', name: 'Пик',  color: 'black', baseVal: 2, order: 1 },
    KARO: { symbol: '♦', name: 'Каро', color: 'red',   baseVal: 3, order: 2 },
    HERC: { symbol: '♥', name: 'Херц', color: 'red',   baseVal: 4, order: 3 },
    TREF: { symbol: '♣', name: 'Треф', color: 'black', baseVal: 5, order: 4 }
  };
  const RANKS = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const RANK_VAL = { '7': 0, '8': 1, '9': 2, '10': 3, 'J': 4, 'Q': 5, 'K': 6, 'A': 7 };
  // Redosled nadesno (suprotno kazaljci na satu): Ти(0) -> Милан(1, десно) -> Јован(2, лево) -> Ти(0)
  const PLAYERS = ['Ти', 'Милан', 'Јован'];

  const GAME_TYPES = {
    PIK:  { id: 'PIK',  name: 'Пик ♠',  base: 2, trump: 'PIK'  },
    KARO: { id: 'KARO', name: 'Каро ♦', base: 3, trump: 'KARO' },
    HERC: { id: 'HERC', name: 'Херц ♥', base: 4, trump: 'HERC' },
    TREF: { id: 'TREF', name: 'Треф ♣', base: 5, trump: 'TREF' },
    BETL: { id: 'BETL', name: 'Бетл',   base: 6, trump: null   },
    SANS: { id: 'SANS', name: 'Санс',   base: 7, trump: null   }
  };
  const GAME_LIST = ['PIK', 'KARO', 'HERC', 'TREF', 'BETL', 'SANS'];
  const BID_NAMES = { 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7' };
  // iPREF: samo kontra (×2) i rekontra (×4). Ništa više od toga ne postoji.
  const KONTRA_LABELS = { 1: '', 2: 'КОНТРА ×2', 4: 'РЕКОНТРА ×4' };

  // =========================================================================
  // 2. DECK & SORTING
  // =========================================================================
  function createFullDeck() {
    const deck = [];
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push({ id: `${suit}_${rank}`, suit, rank, value: RANK_VAL[rank] });
      }
    }
    return deck;
  }

  function shuffleDeck(cards, rng = Math.random) {
    const arr = cards.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function createShuffledDeck(rng = Math.random) {
    return shuffleDeck(createFullDeck(), rng);
  }

  function sortHand(cards) {
    const suitOrder = { PIK: 0, KARO: 1, TREF: 2, HERC: 3 };
    return [...cards].sort((a, b) => {
      if (suitOrder[a.suit] !== suitOrder[b.suit]) return suitOrder[a.suit] - suitOrder[b.suit];
      return a.value - b.value;
    });
  }

  // =========================================================================
  // 3. BIDDING & PRIORITY (iPREF od. 5 & 6)
  // =========================================================================
  function bidPriority(p, forehand) {
    // Forehand = 2, Middle = 1, Dealer = 0
    const dist = (p - forehand + 3) % 3;
    return 2 - dist;
  }

  function canHold(hand, p) {
    if (!hand || hand.prijavaMode) return false;
    if (hand.highestBidder === null || hand.highestBidder === p) return false;
    if (hand.currentBid < 2) return false;
    return bidPriority(p, hand.forehand) > bidPriority(hand.highestBidder, hand.forehand);
  }

  function canRaiseRegular(hand, p) {
    if (!hand || hand.prijavaMode) return false;
    if (hand.currentBid === 0) return true; // otvaranje sa 2
    if (bidPriority(p, hand.forehand) > bidPriority(hand.highestBidder, hand.forehand)) return false; // iPREF od. 5: sa prednošću NIKAD ne podiže
    return hand.currentBid < 7;
  }

  function nextRegularBidValue(hand) {
    return hand.currentBid === 0 ? 2 : hand.currentBid + 1; // tačno za +1
  }

  function getAvailableIgraSuits(hand) {
    const minOrder = hand && hand.prijavaBestSuit ? SUIT_META[hand.prijavaBestSuit].order : 0;
    const suits = SUITS.filter(s => SUIT_META[s].order > minOrder);
    // iPREF od. 6: Na pik se ne može reći slabija
    const canSayWeak = Boolean(hand && hand.prijavaBestSuit && hand.prijavaBestSuit !== 'PIK');
    return { suits, canSayWeak };
  }

  function getPartnerBidSuit(bidHistory, partnerId, trump) {
    if (!Array.isArray(bidHistory)) return null;
    let maxVal = 0;
    for (const item of bidHistory) {
      if (!item || item.player !== partnerId) continue;
      let val = typeof item.val === 'number' ? item.val : null;
      if (val === null && typeof item.text === 'string') {
        const m = item.text.match(/\b([2-5])\b/);
        if (m) val = parseInt(m[1], 10);
      }
      if (val !== null && val >= 2 && val <= 5 && val > maxVal) {
        maxVal = val;
      }
    }
    if (maxVal === 0) return null;
    const suit = SUITS.find(s => SUIT_META[s].baseVal === maxVal) || null;
    return (suit && suit !== trump) ? suit : null;
  }

  // =========================================================================
  // 4. REFE & CONTRACT RULES (iPREF od. 8, 10, 12)
  // =========================================================================
  function canWriteRefe(bule) {
    // iPREF od. 10: nikad dok su nečije bule ispod 0 (0 ne smeta)
    return Array.isArray(bule) && bule.length === 3 && bule.every(b => b >= 0);
  }

  function tryWriteRefeAll(match, fallbackRefePerPlayer = 2) {
    if (!match || !canWriteRefe(match.bule)) {
      return { written: false, reason: 'Нечија була је испод 0' };
    }
    const limit = match.refePerPlayer !== undefined ? match.refePerPlayer : fallbackRefePerPlayer;
    let any = false;
    for (let i = 0; i < 3; i++) {
      if (match.refeTotalWritten[i] < limit) {
        match.refeTotalWritten[i] += 1;
        match.refeOpen[i] += 1;
        any = true;
      }
    }
    return { written: any, reason: any ? '' : 'Сви су потрошили лимит рефеа' };
  }

  function getHandV(contractVal, kontraFactor, refeFactor) {
    // iPREF od. 12: v = (vrednost kontrakta + 1 za igru) * 2 * faktor kontre (1, 2, 4) * faktor refea (1, 2)
    return contractVal * 2 * kontraFactor * refeFactor;
  }

  function isIgraPik(gameType, isHandGame) {
    return gameType === 'PIK' && Boolean(isHandGame);
  }

  function isUnrefedPikTalon(gameType, isHandGame, isRefeHand) {
    return gameType === 'PIK' && !isHandGame && !isRefeHand;
  }

  function canGiveKontra(gameType, isHandGame) {
    // Projektni zahtev: igra-pik ne dozvoljava kontru
    return !isIgraPik(gameType, isHandGame);
  }

  function canUseZovem(unrefedPik) {
    // iPREF od. 8: Zovem nije dozvoljeno na pik sa talonom kad odigravač nema otvoren refe
    return !unrefedPik;
  }

  function canUseSamLabel(gameType, unrefedPik) {
    // iPREF od. 8: nema "sam" u betlu ni na piku sa talonom bez otvorenog refea
    return gameType !== 'BETL' && !unrefedPik;
  }

  // =========================================================================
  // 5. TRICK PLAY & EARLY END (iPREF od. 9)
  // =========================================================================
  function getLegalMoveInfo(playerHand, trick, trumpSuit) {
    if (!trick || trick.length === 0) {
      return { legalCards: playerHand, reason: 'Твој излаз — одиграј било коју карту.' };
    }
    const leadSuit = trick[0].card.suit;
    const leadMeta = SUIT_META[leadSuit];
    const sameSuit = playerHand.filter(c => c.suit === leadSuit);
    if (sameSuit.length > 0) {
      return {
        legalCards: sameSuit,
        reason: `Тражена боја: ${leadMeta.name} ${leadMeta.symbol} — мораш одговорити ${leadMeta.name} ${leadMeta.symbol}.`
      };
    }
    if (trumpSuit) {
      const trumps = playerHand.filter(c => c.suit === trumpSuit);
      if (trumps.length > 0) {
        const tMeta = SUIT_META[trumpSuit];
        return {
          legalCards: trumps,
          reason: `Немаш ${leadMeta.name} ${leadMeta.symbol} — мораш бацити адут (${tMeta.name} ${tMeta.symbol}).`
        };
      }
    }
    return {
      legalCards: playerHand,
      reason: `Немаш ${leadMeta.name} ${leadMeta.symbol}${trumpSuit ? ' ни адута' : ''} — можеш бацити било шта.`
    };
  }

  function getLegalCards(playerHand, trick, trumpSuit) {
    return getLegalMoveInfo(playerHand, trick, trumpSuit).legalCards;
  }

  function determineTrickWinner(trick, trumpSuit) {
    const leadSuit = trick[0].card.suit;
    let best = trick[0];
    for (let i = 1; i < trick.length; i++) {
      const curr = trick[i];
      const bestIsTrump = Boolean(trumpSuit && best.card.suit === trumpSuit);
      const currIsTrump = Boolean(trumpSuit && curr.card.suit === trumpSuit);
      if (currIsTrump && !bestIsTrump) best = curr;
      else if (currIsTrump && bestIsTrump && curr.card.value > best.card.value) best = curr;
      else if (!bestIsTrump && curr.card.suit === leadSuit && curr.card.value > best.card.value) best = curr;
    }
    return best.player;
  }

  function checkEarlyHandEnd(gameType, declarer, activePlayers, tricksWon, trickNumber) {
    if (gameType === 'BETL' && tricksWon[declarer] >= 1) {
      return { ended: true, reason: 'Бетл стаје — одигравач је однео штих' };
    }
    const defTricks = activePlayers
      .filter(p => p !== declarer)
      .reduce((s, p) => s + tricksWon[p], 0);
    if (gameType !== 'BETL' && defTricks >= 5) {
      return { ended: true, reason: 'Рани крај — пратиоци су стигли до 5 штихова' };
    }
    if (trickNumber >= 10) {
      return { ended: true, reason: '' };
    }
    return { ended: false, reason: '' };
  }

  // =========================================================================
  // 6. PONUDA (iPREF od. 9)
  // =========================================================================
  function getOfferRespondents(type, declarer, activePlayers, kontraGiver, inviter) {
    const defenders = activePlayers.filter(p => p !== declarer);
    if (type === 'ALL') {
      return [...defenders];
    }
    if (kontraGiver !== null && kontraGiver !== undefined) {
      return [kontraGiver];
    }
    if (inviter !== null && inviter !== undefined) {
      return [inviter];
    }
    if (defenders.length === 1) {
      return [defenders[0]];
    }
    return [...defenders];
  }

  function applyAcceptedOfferTricks(hand, offer) {
    if (!hand || !offer) return;
    if (offer.type === 'ALL') {
      const remaining = 10 - (hand.tricksWon[0] + hand.tricksWon[1] + hand.tricksWon[2]);
      hand.tricksWon[hand.declarer] += remaining;
    } else if (offer.type === 'NO_FALL') {
      hand.tricksWon[hand.declarer] = 0;
    } else if (offer.type === 'TRICKS') {
      const holder = hand.inviter !== null ? hand.inviter : hand.activePlayers.find(p => p !== hand.declarer);
      const otherDef = hand.activePlayers.find(p => p !== hand.declarer && p !== holder);
      hand.tricksWon[holder] = offer.targetTricks;
      if (otherDef !== undefined) hand.tricksWon[otherDef] = 0;
      hand.tricksWon[hand.declarer] = 10 - offer.targetTricks;
    }
  }

  /**
   * Tačna procena otvorene ponude ("Носим све" / "Немам пад") za bota i savetnika.
   * Koristi otvorene karte svih aktivnih igrača (kako iPREF od. 9 i nalaže za ALL/NO_FALL).
   */
  function evaluateOpenCardsOffer(hand) {
    if (!hand || !hand.offer) return false;
    const offer = hand.offer;
    const decl = hand.declarer;
    const defenders = hand.activePlayers.filter(p => p !== decl);
    const declCards = hand.hands[decl] || [];
    const defCards = defenders.flatMap(d => hand.hands[d] || []);

    if (offer.type === 'NO_FALL' && hand.gameType === 'BETL') {
      // U Betlu odigravač nema pad ako u svakoj boji u kojoj ima karte može da se podvuče
      // (ili ako ima najviše karti niže/bezbedne bez opasnog visokog singla/para naspram nižih karata odbrane).
      if (declCards.length === 0) return true;
      for (const s of SUITS) {
        const dc = declCards.filter(c => c.suit === s).sort((a, b) => a.value - b.value);
        if (dc.length === 0) continue;
        const opp = defCards.filter(c => c.suit === s).sort((a, b) => a.value - b.value);
        if (opp.length === 0) continue;
        // Ako je najniža karta odigravača u toj boji veća od najniže karte odbrane,
        // odbrana može da krene malom i natera odigravača da ponese štih!
        if (dc[0].value > opp[0].value) {
          return false;
        }
        // Takođe proveri parove/duže kombinacije: svaka i-ta karta odigravača mora imati
        // bar jednu kartu odbrane iznad nje ili da odbrana nema niže karte za rušenje
        let lowerOppCount = 0;
        for (let i = 0; i < dc.length; i++) {
          const oppLower = opp.filter(c => c.value < dc[i].value).length;
          if (oppLower > i) {
            lowerOppCount++;
          }
        }
        if (lowerOppCount > 0) return false;
      }
      return true;
    }

    if (offer.type === 'ALL') {
      const trump = GAME_TYPES[hand.gameType].trump;
      if (declCards.length === 0) return true;

      // Ako je trenutno štih u toku i odbrana već ima nepobedivu kartu
      if (hand.currentTrick && hand.currentTrick.length > 0) {
        const alreadyPlayedByDecl = hand.currentTrick.some(t => t.player === decl);
        if (alreadyPlayedByDecl) {
          const currWin = determineTrickWinner(hand.currentTrick, trump);
          if (currWin !== decl) return false;
        }
      }

      // Ako postoji adut: odigravač mora kontrolisati sve preostale adute odbrane
      if (trump) {
        const declTrumps = declCards.filter(c => c.suit === trump).sort((a, b) => b.value - a.value);
        const defTrumps = defCards.filter(c => c.suit === trump).sort((a, b) => b.value - a.value);
        const maxSingleDefTrumps = Math.max(0, ...defenders.map(d => (hand.hands[d] || []).filter(c => c.suit === trump).length));
        if (declTrumps.length < maxSingleDefTrumps) return false;
        if (defTrumps.length > 0 && (declTrumps.length === 0 || declTrumps[0].value < defTrumps[0].value)) {
          return false;
        }
        // Ako odigravač ima sve najjače adute, proveri da li mu svaka bočna karta nosi (ili se adutima izvlače)
        for (const s of SUITS) {
          if (s === trump) continue;
          const dc = declCards.filter(c => c.suit === s).sort((a, b) => b.value - a.value);
          if (dc.length === 0) continue;
          const opp = defCards.filter(c => c.suit === s).sort((a, b) => b.value - a.value);
          if (opp.length === 0) continue;
          // Ako bilo koja karta odbrane u toj boji tuče najnižu kartu odigravača (a odigravač ima manje aduta za pokrivanje)
          if (opp[0].value > dc[dc.length - 1].value) {
            // Proveri da li su sve karte odigravača u toj boji iznad svih karata odbrane
            const unbeatable = dc.every(c => c.value > opp[0].value);
            if (!unbeatable) return false;
          }
        }
        return true;
      }

      // Sans (bez aduta): u svakoj boji koju odigravač ima, sve njegove karte moraju biti jače od karata odbrane
      for (const s of SUITS) {
        const dc = declCards.filter(c => c.suit === s).sort((a, b) => b.value - a.value);
        if (dc.length === 0) continue;
        const opp = defCards.filter(c => c.suit === s).sort((a, b) => b.value - a.value);
        if (opp.length > 0 && dc[dc.length - 1].value < opp[0].value) {
          return false;
        }
      }
      return true;
    }

    return false;
  }

  // =========================================================================
  // 7. SCORING, BULA CAP, ODLAZAK U BULU & RANKING (iPREF od. 11-15)
  // =========================================================================
  function determineFallenDefenders({ gameType, declPassed, kontraFactor, kontraGiver, inviter, defenders, tricksWon }) {
    const isBetl = gameType === 'BETL';
    const isTwoPlayer = defenders.length === 1;
    const totalDefTricks = defenders.reduce((s, p) => s + tricksWon[p], 0);
    const fallenDefenders = [];

    if (isBetl) {
      if (declPassed && kontraFactor > 1 && kontraGiver !== null && kontraGiver !== undefined) {
        fallenDefenders.push(kontraGiver);
      }
      return fallenDefenders;
    }

    if (declPassed) {
      if (kontraFactor > 1 && kontraGiver !== null && kontraGiver !== undefined) {
        // Davalac kontre pada jer pratioci nisu stigli do 5
        fallenDefenders.push(kontraGiver);
      } else if (inviter !== null && inviter !== undefined) {
        if (totalDefTricks < 4) fallenDefenders.push(inviter);
      } else if (isTwoPlayer) {
        if (tricksWon[defenders[0]] < 2) fallenDefenders.push(defenders[0]);
      } else {
        if (totalDefTricks < 4) {
          defenders.forEach(d => {
            if (tricksWon[d] < 2) fallenDefenders.push(d);
          });
        }
      }
    }

    return fallenDefenders;
  }

  /**
   * Vraća listu pratilaca koji su pali u zabeleženoj ruci iz match.history.
   * Radi i za istorijske (ranije sačuvane) ruke koje nemaju eksplicitno polje `fallenDefenders`,
   * tako što retroaktivno primenjuje tačno iPREF pravilo iz `determineFallenDefenders`.
   */
  function getHistoryFallenDefenders(item) {
    if (!item || item.allPass || item.noPlay) return [];
    if (Array.isArray(item.fallenDefenders)) return item.fallenDefenders;
    const defenders = Array.isArray(item.followers) ? item.followers : [];
    const tricksWon = Array.isArray(item.tricksWon) ? item.tricksWon : [0, 0, 0];
    const inferredGameType = item.gameType
      || (/Бетл|Betl/i.test(String(item.gameName || '')) ? 'BETL' : 'PIK');
    return determineFallenDefenders({
      gameType: inferredGameType,
      declPassed: Boolean(item.declPassed),
      kontraFactor: item.kontraFactor || 1,
      kontraGiver: item.kontraGiver !== undefined ? item.kontraGiver : null,
      inviter: item.inviter !== undefined ? item.inviter : null,
      defenders,
      tricksWon
    });
  }

  /**
   * Ograničenje smanjenja bule odigravača da zbir bula sva 3 igrača nikad ne ode ispod 0 (iPREF od. 12).
   * Poziva se NAKON što su padovi pratilaca iz iste ruke već dodati u `bule`.
   */
  function applyBulaPassWithCap(bule, declarer, rawV) {
    const sumAfterFalls = bule[0] + bule[1] + bule[2];
    const maxReduction = Math.max(0, sumAfterFalls);
    const appliedReduction = Math.min(rawV, maxReduction);
    const isCapped = appliedReduction < rawV;
    bule[declarer] -= appliedReduction;
    return { appliedReduction, isCapped };
  }

  function scoreNoPlayHand(match, hand) {
    const decl = hand.declarer;
    const refeFactor = hand.isRefeHand ? 2 : 1;
    const rawV = getHandV(hand.contractValue, 1, refeFactor);
    if (hand.isRefeHand && match.refeOpen[decl] > 0) match.refeOpen[decl] -= 1;

    const cap = applyBulaPassWithCap(match.bule, decl, rawV);
    const bulaSum = match.bule[0] + match.bule[1] + match.bule[2];
    return {
      rawV,
      refeFactor,
      cap,
      bulaSum,
      matchOver: bulaSum <= 0
    };
  }

  function scorePlayedHand(match, hand) {
    const decl = hand.declarer;
    const refeFactor = hand.isRefeHand ? 2 : 1;
    const kontraFactor = hand.kontraFactor;
    const rawV = getHandV(hand.contractValue, kontraFactor, refeFactor);

    if (hand.isRefeHand && match.refeOpen[decl] > 0) match.refeOpen[decl] -= 1;

    const declTricks = hand.tricksWon[decl];
    const defenders = hand.activePlayers.filter(p => p !== decl);
    const totalDefTricks = defenders.reduce((s, p) => s + hand.tricksWon[p], 0);
    const isBetl = hand.gameType === 'BETL';
    const declPassed = isBetl ? (declTricks === 0) : (declTricks >= 6);

    const fallenDefenders = determineFallenDefenders({
      gameType: hand.gameType,
      declPassed,
      kontraFactor,
      kontraGiver: hand.kontraGiver,
      inviter: hand.inviter,
      defenders,
      tricksWon: hand.tricksWon
    });

    // Padovi pratilaca se prvo dodaju na bule (iPREF od. 12: pad je uvek v)
    fallenDefenders.forEach(d => {
      match.bule[d] += rawV;
    });

    let appliedUnit = rawV;
    let capInfo = { appliedReduction: rawV, isCapped: false };

    if (declPassed) {
      capInfo = applyBulaPassWithCap(match.bule, decl, rawV);
      appliedUnit = capInfo.appliedReduction;
    } else {
      match.bule[decl] += rawV;
    }

    // Supe (iPREF od. 13)
    const handSupeEntries = []; // [{ writer, amount, tricks? }]
    if (isBetl) {
      if (!declPassed) {
        const perDef = (hand.isHandGame ? 70 : 60) * refeFactor;
        if (kontraFactor > 1 && hand.kontraGiver !== null) {
          const pts = perDef * 2 * kontraFactor;
          match.supe[hand.kontraGiver][decl] += pts;
          handSupeEntries.push({ writer: hand.kontraGiver, amount: pts, tricks: null });
        } else {
          defenders.forEach(d => {
            match.supe[d][decl] += perDef;
            handSupeEntries.push({ writer: d, amount: perDef, tricks: null });
          });
        }
      }
    } else {
      const unitForSupe = declPassed ? appliedUnit : rawV;
      if (kontraFactor > 1 && hand.kontraGiver !== null) {
        const pts = totalDefTricks * unitForSupe;
        if (pts > 0) {
          match.supe[hand.kontraGiver][decl] += pts;
          handSupeEntries.push({ writer: hand.kontraGiver, amount: pts, tricks: totalDefTricks });
        }
      } else if (hand.inviter !== null) {
        const pts = totalDefTricks * unitForSupe;
        if (pts > 0) {
          match.supe[hand.inviter][decl] += pts;
          handSupeEntries.push({ writer: hand.inviter, amount: pts, tricks: totalDefTricks });
        }
      } else {
        defenders.forEach(d => {
          const t = hand.tricksWon[d];
          if (t > 0) {
            const pts = t * unitForSupe;
            match.supe[d][decl] += pts;
            handSupeEntries.push({ writer: d, amount: pts, tricks: t });
          }
        });
      }
    }

    // Odlazak u bulu (iPREF od. 11): tačno 1 pali pratilac i postoji drugi protivnik u igri
    let odlazakEligible = null;
    if (fallenDefenders.length === 1 && defenders.length === 2) {
      const fallen = fallenDefenders[0];
      const otherDef = defenders.find(p => p !== fallen);
      odlazakEligible = { fallen, otherDef, decl, v: rawV, supeEntries: handSupeEntries, taken: false };
    }

    const bulaSum = match.bule[0] + match.bule[1] + match.bule[2];
    return {
      rawV,
      refeFactor,
      kontraFactor,
      declTricks,
      defenders,
      totalDefTricks,
      isBetl,
      declPassed,
      fallenDefenders,
      capInfo,
      appliedUnit,
      handSupeEntries,
      odlazakEligible,
      bulaSum,
      matchOver: bulaSum <= 0
    };
  }

  function applyOdlazakUBulu(match, odlazakState) {
    if (!match || !odlazakState || odlazakState.taken) return false;
    const { fallen, otherDef, decl, v, supeEntries } = odlazakState;
    match.bule[fallen] -= v;
    match.bule[otherDef] += v;
    (supeEntries || []).forEach(entry => {
      match.supe[entry.writer][decl] -= entry.amount;
      match.supe[otherDef][decl] += entry.amount;
    });
    odlazakState.taken = true;
    return true;
  }

  // iPREF od. 15: rezultat = (supe upisane njemu) - (supe koje je on upisao drugima) + 10 * konačne bule
  function computeIprefResults(match) {
    const R = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      let received = 0;
      let given = 0;
      for (let j = 0; j < 3; j++) {
        if (i === j) continue;
        received += match.supe[j][i];
        given += match.supe[i][j];
      }
      R[i] = received - given + 10 * match.bule[i];
    }
    return R;
  }

  function rankPlayersIpref(match, results) {
    const totalSupeGiven = [0, 1, 2].map(i =>
      [0, 1, 2].reduce((s, j) => s + (i === j ? 0 : match.supe[i][j]), 0)
    );
    return [0, 1, 2].sort((a, b) => {
      if (results[a] !== results[b]) return results[a] - results[b]; // manje je bolje
      if (match.bule[a] !== match.bule[b]) return match.bule[a] - match.bule[b]; // manje bule bolje
      if (results[0] === results[1] && results[1] === results[2]) {
        if (totalSupeGiven[a] !== totalSupeGiven[b]) return totalSupeGiven[b] - totalSupeGiven[a];
        return a - b;
      }
      if (match.supe[a][b] !== match.supe[b][a]) return match.supe[b][a] - match.supe[a][b];
      if (totalSupeGiven[a] !== totalSupeGiven[b]) return totalSupeGiven[b] - totalSupeGiven[a];
      return a - b;
    });
  }

  // =========================================================================
  // 8. iPREF DODATAK EVALUATION HELPERS
  // =========================================================================
  function hasTopPairSuitHead(suitCards) {
    const r = new Set(suitCards.map(c => c.rank));
    return (r.has('A') && (r.has('K') || r.has('Q') || r.has('J'))) || (r.has('K') && r.has('Q'));
  }

  function hasTruthfulSuitStrength(cards, suit) {
    const sc = cards.filter(c => c.suit === suit);
    if (sc.length < 3) return false;
    // iPREF Dodatak: "Svakih pet karata je dobro."
    if (sc.length >= 5) return true;
    // Sa 3 ili 4 karte: A K, A Q, A J ili K Q na čelu boje
    if (hasTopPairSuitHead(sc)) return true;
    // Sa 4 karte (Q/K/A x x x): dobra uz asa i kralja u drugim bojama,
    // ili uz još jednu dobru boju od 4 ili 5 karata
    if (sc.length === 4) {
      const hasHonor = sc.some(c => c.rank === 'A' || c.rank === 'K' || c.rank === 'Q');
      if (!hasHonor) return false;
      const otherCards = cards.filter(c => c.suit !== suit);
      if (otherCards.some(c => c.rank === 'A') && otherCards.some(c => c.rank === 'K')) return true;
      for (const s2 of SUITS) {
        if (s2 === suit) continue;
        const sc2 = otherCards.filter(c => c.suit === s2);
        if (sc2.length >= 5 || (sc2.length === 4 && hasTopPairSuitHead(sc2))) return true;
      }
    }
    return false;
  }

  function hasTruthfulBetlShape(cards) {
    const highAK = cards.filter(c => c.rank === 'A' || c.rank === 'K').length;
    if (highAK > 1) return false;
    for (const s of SUITS) {
      const sc = cards.filter(c => c.suit === s).sort((a, b) => a.value - b.value);
      if (sc.length === 1 && sc[0].value >= 4) return false; // goli J/Q/K/A
      if (sc.length === 2 && sc[0].value >= 3) return false; // nezaštićen par 10+
    }
    return true;
  }

  function hasTruthfulSansShape(cards) {
    const aces = cards.filter(c => c.rank === 'A').length;
    const kings = cards.filter(c => c.rank === 'K').length;
    let stoppedSuits = 0;
    for (const s of SUITS) {
      const sc = cards.filter(c => c.suit === s);
      const hasA = sc.some(c => c.rank === 'A');
      const hasK = sc.some(c => c.rank === 'K');
      const hasQ = sc.some(c => c.rank === 'Q');
      if (hasA || (hasK && sc.length >= 2) || (hasQ && sc.length >= 3)) stoppedSuits++;
    }
    return (aces >= 3 || (aces >= 2 && kings >= 2)) && stoppedSuits >= 3;
  }

  function estimateSansPower(cards) {
    let pts = 0;
    for (const s of SUITS) {
      const sc = cards.filter(c => c.suit === s).sort((a, b) => b.value - a.value);
      const len = sc.length;
      if (!len) continue;
      const r = new Set(sc.map(c => c.rank));
      if (r.has('A') && r.has('K') && r.has('Q')) pts += len;
      else if (r.has('A') && r.has('K')) pts += len >= 5 ? (len - 0.4) : (len === 4 ? 3.1 : (len === 3 ? 2.3 : 2.0));
      else if (r.has('A') && r.has('Q') && r.has('J')) pts += len >= 4 ? (len - 0.5) : 2.3;
      else if (r.has('A') && r.has('Q')) pts += len >= 4 ? 2.5 : (len === 3 ? 1.7 : 1.3);
      else if (r.has('A')) pts += 1.0 + (len >= 5 ? 1.5 : (len === 4 ? 0.5 : 0));
      else if (r.has('K') && r.has('Q') && r.has('J')) pts += len >= 4 ? (len - 1.0) : 2.0;
      else if (r.has('K') && r.has('Q')) pts += len >= 4 ? 1.8 : (len === 3 ? 1.3 : 1.0);
      else if (r.has('K') && len >= 2) pts += (len >= 3 && (r.has('J') || r.has('10'))) ? 0.9 : 0.6;
      else if (r.has('Q') && len >= 3) pts += 0.3;
    }
    return +pts.toFixed(2);
  }

  function countTrumpTricks(cards, trump) {
    if (!trump) return 0;
    const myTrumps = cards.filter(c => c.suit === trump).map(c => c.value).sort((a, b) => a - b);
    if (myTrumps.length === 0) return 0;
    const missing = [7, 6, 5, 4, 3, 2, 1, 0].filter(v => !myTrumps.includes(v));
    let tricks = 0;
    for (const m of missing) {
      if (myTrumps.length === 0) break;
      const beatIdx = myTrumps.findIndex(v => v > m);
      if (beatIdx !== -1) {
        myTrumps.splice(beatIdx, 1);
        tricks++;
      } else {
        myTrumps.shift();
      }
    }
    tricks += myTrumps.length;
    return tricks;
  }

  function evaluateFollowRezoni(cards, gameType, seat, firstDefenderFollowed, handContext = null) {
    const trump = GAME_TYPES[gameType].trump;
    const isSans = gameType === 'SANS';
    const trumpCards = trump ? cards.filter(c => c.suit === trump) : [];
    const trumpTricks = trump ? countTrumpTricks(cards, trump) : 0;
    const boughtTalon = (handContext && !handContext.isHandGame && handContext.originalTalon) ? handContext.originalTalon : [];

    let sideRezoni = 0;
    let aceShortCount = 0;
    let hasAceSideRezon = false;

    for (const s of SUITS) {
      if (s === trump) continue;
      const sc = cards.filter(c => c.suit === s);
      const hasA = sc.some(c => c.rank === 'A');
      const hasK = sc.some(c => c.rank === 'K');
      if (hasA && sc.length <= 4) aceShortCount++;
      if (hasA || (hasK && sc.length >= 2)) {
        if (hasA) hasAceSideRezon = true;
        const topVal = hasA ? 7 : 6;
        const declBoughtSmaller = boughtTalon.some(t => t.suit === s && t.value < topVal);
        const val = (isSans || sc.length <= 3 || declBoughtSmaller) ? 1.0 : 0.5;
        sideRezoni += val;
      }
    }

    const totalRezoni = +(trumpTricks + sideRezoni).toFixed(1);
    const declSeat = handContext ? handContext.declarer : 2;
    const isFirstDef = seat === (declSeat + 1) % 3;
    const isSecondDef = seat === (declSeat + 2) % 3;

    const twoShortAces = aceShortCount >= 2;
    const fourPlusTrumps = Boolean(trump && trumpCards.length >= 4);
    const aqInBoughtDouble = (
      boughtTalon.length === 2 &&
      boughtTalon[0].suit === boughtTalon[1].suit &&
      boughtTalon[0].suit !== trump &&
      cards.some(c => c.suit === boughtTalon[0].suit && c.rank === 'A') &&
      cards.some(c => c.suit === boughtTalon[0].suit && c.rank === 'Q')
    );
    const noTrumpBlock = Boolean(trump && trumpCards.length === 0 && !twoShortAces && !aqInBoughtDouble);

    let hasValidRezon = false;
    let ruleSummary = '';

    if (isSecondDef && !firstDefenderFollowed) {
      hasValidRezon = true;
      ruleSummary = 'Први пратилац није дошао, па као други можеш пратити/звати слободно.';
    } else if (noTrumpBlock) {
      hasValidRezon = false;
      ruleSummary = 'Без иједног адута потребна су бар 2 кеца (у бојама до 4 карте).';
    } else if (twoShortAces) {
      hasValidRezon = true;
      ruleSummary = 'Имаш 2 кеца у кратким бојама (≤4 карте) — увек довољан резон.';
    } else if (fourPlusTrumps) {
      hasValidRezon = true;
      ruleSummary = `Имаш ${trumpCards.length} адута (4+ је увек довољан резон).`;
    } else if (aqInBoughtDouble) {
      hasValidRezon = true;
      ruleSummary = 'Имаш A-Q у боји где је одигравач купио 2 карте — довољан резон.';
    } else if (isFirstDef || isSans) {
      hasValidRezon = totalRezoni >= 2;
      ruleSummary = isSans
        ? `Санс: ${totalRezoni} рез. (потребно ≥ 2 резона).`
        : `Први пратилац: ${totalRezoni} рез. (${trumpTricks} ад. + ${sideRezoni} боч.; потребно ≥ 2).`;
    } else {
      hasValidRezon = totalRezoni >= 3 || trumpTricks >= 2 || (trumpTricks >= 1 && hasAceSideRezon);
      ruleSummary = `Други пратилац (кад први прати): ${totalRezoni} рез. (${trumpTricks} ад. + ${sideRezoni} боч.; потребно ≥ 3 рез., 2 ад. штиха или 1 ад. + А).`;
    }

    return { totalRezoni, trumpTricks, sideRezoni, aceShortCount, trumpCount: trumpCards.length, hasValidRezon, ruleSummary };
  }

  // =========================================================================
  // 9. VOID TRACKING & CONDITIONED SAMPLING (shared by Hard Bot & Coach)
  // =========================================================================
  function createEmptyVoidSuits() {
    return { 0: [], 1: [], 2: [] };
  }

  function recordObservedVoids(voidSuits, player, cardSuit, leadSuit, trump) {
    if (!voidSuits || !leadSuit || cardSuit === leadSuit) return voidSuits;
    if (!Array.isArray(voidSuits[player])) voidSuits[player] = [];
    if (!voidSuits[player].includes(leadSuit)) voidSuits[player].push(leadSuit);
    // iPREF od. 9: ako igrač nije pratio boju niti sekao adutom, nema ni aduta!
    if (trump && cardSuit !== trump && !voidSuits[player].includes(trump)) {
      voidSuits[player].push(trump);
    }
    return voidSuits;
  }

  function reconstructVoidSuits(hand) {
    const vs = createEmptyVoidSuits();
    if (!hand || !hand.gameType || !GAME_TYPES[hand.gameType]) return vs;
    const trump = GAME_TYPES[hand.gameType].trump;
    const processPlays = (plays) => {
      if (!Array.isArray(plays) || plays.length < 2) return;
      const leadSuit = plays[0] && plays[0].card ? plays[0].card.suit : null;
      if (!leadSuit) return;
      for (let i = 1; i < plays.length; i++) {
        const pl = plays[i];
        if (pl && pl.card) recordObservedVoids(vs, pl.player, pl.card.suit, leadSuit, trump);
      }
    };
    if (Array.isArray(hand.trickLog)) {
      hand.trickLog.forEach(t => processPlays(t && t.plays));
    }
    processPlays(hand.currentTrick);
    return vs;
  }

  /**
   * Uslovljeno uzorkovanje protivničkih karata koje striktno poštuje poznate prazne boje (voidSuits).
   * Koriste ga i Hard botovi i Savetnik (sa Common Random Numbers za poređenje bez šuma).
   */
  function sampleConditionedHands({ unseen, otherSeats, needBySeat, voidSuits, forbiddenIdsBySeat = null, rng = Math.random }) {
    const voidSets = {};
    const forbSets = {};
    for (const p of otherSeats) {
      voidSets[p] = new Set((voidSuits && Array.isArray(voidSuits[p])) ? voidSuits[p] : []);
      forbSets[p] = new Set((forbiddenIdsBySeat && Array.isArray(forbiddenIdsBySeat[p])) ? forbiddenIdsBySeat[p] : []);
    }

    // Dva protivnika (ili jedan aktivan + jedan pauzira): rasporedi po ograničenjima
    const ordered = [...otherSeats].sort((a, b) =>
      (voidSets[b].size + forbSets[b].size) - (voidSets[a].size + forbSets[a].size)
    );

    for (let attempt = 0; attempt < 8; attempt++) {
      const pool = shuffleDeck(unseen, rng);
      const assigned = {};
      let ok = true;

      if (ordered.length === 2) {
        const pA = ordered[0];
        const pB = ordered[1];
        const needA = needBySeat[pA] || 0;
        const needB = needBySeat[pB] || 0;
        const vA = voidSets[pA];
        const vB = voidSets[pB];
        const fA = forbSets[pA];
        const fB = forbSets[pB];

        // Karte koje sme da drži samo pA (jer je pB void ili mu je karta zabranjena) i obrnuto
        const onlyA = [];
        const onlyB = [];
        const both = [];
        const neither = [];
        for (const c of pool) {
          const okA = !vA.has(c.suit) && !fA.has(c.id);
          const okB = !vB.has(c.suit) && !fB.has(c.id);
          if (okA && !okB) onlyA.push(c);
          else if (!okA && okB) onlyB.push(c);
          else if (okA && okB) both.push(c);
          else neither.push(c);
        }

        // Koliko viška karata ostaje van ruku ova 2 igrača (npr. 2 bačene u talon)
        const extra = pool.length - (needA + needB);
        // Ako je extra === 0, SVE onlyA moraju kod pA i SVE onlyB moraju kod pB.
        // Kad extra > 0 (npr. 2 bačene karte u talonu), najviše `extra` karata sme otići u talon.
        const maxDiscardFromOnlyA = Math.min(onlyA.length, extra);
        const minTakeA = Math.max(0, onlyA.length - maxDiscardFromOnlyA);
        const maxDiscardFromOnlyB = Math.min(onlyB.length, extra);
        const minTakeB = Math.max(0, onlyB.length - maxDiscardFromOnlyB);

        if (minTakeA > needA || minTakeB > needB) {
          ok = false;
        } else {
          // Izmešaj prioritete ali garantuj bar minTakeA / minTakeB
          const takeOnlyA = onlyA.slice(0, Math.min(onlyA.length, needA));
          const takeOnlyB = onlyB.slice(0, Math.min(onlyB.length, needB));
          const remA = needA - takeOnlyA.length;
          const remB = needB - takeOnlyB.length;
          if (remA + remB > both.length) {
            ok = false;
          } else {
            assigned[pA] = [...takeOnlyA, ...both.slice(0, remA)];
            assigned[pB] = [...takeOnlyB, ...both.slice(remA, remA + remB)];
          }
        }
      } else {
        let rem = pool;
        for (const p of ordered) {
          const need = needBySeat[p] || 0;
          const v = voidSets[p];
          const f = forbSets[p];
          const allowed = rem.filter(c => !v.has(c.suit) && !f.has(c.id));
          if (allowed.length < need) {
            ok = false;
            break;
          }
          const picked = allowed.slice(0, need);
          const pickedIds = new Set(picked.map(c => c.id));
          assigned[p] = picked;
          rem = rem.filter(c => !pickedIds.has(c.id));
        }
      }

      if (ok) return assigned;
    }

    // Bezbedan fallback ako podaci imaju nekonzistentna ograničenja
    const fallback = shuffleDeck(unseen, rng);
    const assigned = {};
    let off = 0;
    for (const p of otherSeats) {
      const need = needBySeat[p] || 0;
      assigned[p] = fallback.slice(off, off + need);
      off += need;
    }
    return assigned;
  }

  // =========================================================================
  // 10. PERSISTENCE RECOVERY HELPERS (srpski_preferans_active_match)
  // =========================================================================
  function normalizeLoadedMatchPayload(p) {
    if (!p || !p.match || !p.hand || !Array.isArray(p.hand.hands) || p.hand.hands.length !== 3) {
      return null;
    }
    const match = p.match;
    const hand = p.hand;
    if (!Array.isArray(match.bule) || match.bule.length !== 3) return null;
    if (!Array.isArray(match.supe) || match.supe.length !== 3) return null;
    if (!Array.isArray(match.refeOpen)) match.refeOpen = [0, 0, 0];
    if (!Array.isArray(match.refeTotalWritten)) match.refeTotalWritten = [0, 0, 0];
    if (!Array.isArray(match.history)) match.history = [];

    hand.playedCardIds = new Set(Array.isArray(hand.playedCardIds) ? hand.playedCardIds : []);
    if (!Array.isArray(hand.bidHistory)) hand.bidHistory = [];
    if (!Array.isArray(hand.callHistory)) hand.callHistory = [];
    if (!Array.isArray(hand.currentTrick)) hand.currentTrick = [];
    if (!Array.isArray(hand.activePlayers)) hand.activePlayers = [];
    if (!hand.voidSuits || typeof hand.voidSuits !== 'object') {
      hand.voidSuits = reconstructVoidSuits(hand);
    } else {
      for (const s of [0, 1, 2]) {
        if (!Array.isArray(hand.voidSuits[s])) hand.voidSuits[s] = [];
      }
    }

    const fullTrickPending = (
      hand.phase === 'PLAYING' &&
      hand.activePlayers.length > 0 &&
      hand.currentTrick.length >= hand.activePlayers.length
    );

    hand.trickResolving = false;

    const selectedDiscardIds = new Set(Array.isArray(p.selectedDiscardIds) ? p.selectedDiscardIds : []);
    const lastHandOdlazak = p.lastHandOdlazak || null;
    const lastSummary = p.lastSummary || null;

    return {
      match,
      hand,
      selectedDiscardIds,
      lastHandOdlazak,
      lastSummary,
      needsTrickResolve: fullTrickPending,
      needsSummaryRestore: hand.phase === 'DONE',
      needsBotTalonTimer: hand.phase === 'TALON_REVEAL' && hand.declarer !== 0
    };
  }

  return {
    SUITS,
    SUIT_META,
    RANKS,
    RANK_VAL,
    PLAYERS,
    GAME_TYPES,
    GAME_LIST,
    BID_NAMES,
    KONTRA_LABELS,
    createFullDeck,
    shuffleDeck,
    createShuffledDeck,
    sortHand,
    bidPriority,
    canHold,
    canRaiseRegular,
    nextRegularBidValue,
    getAvailableIgraSuits,
    getPartnerBidSuit,
    canWriteRefe,
    tryWriteRefeAll,
    getHandV,
    isIgraPik,
    isUnrefedPikTalon,
    canGiveKontra,
    canUseZovem,
    canUseSamLabel,
    getLegalMoveInfo,
    getLegalCards,
    determineTrickWinner,
    checkEarlyHandEnd,
    getOfferRespondents,
    applyAcceptedOfferTricks,
    evaluateOpenCardsOffer,
    determineFallenDefenders,
    getHistoryFallenDefenders,
    applyBulaPassWithCap,
    scoreNoPlayHand,
    scorePlayedHand,
    applyOdlazakUBulu,
    computeIprefResults,
    rankPlayersIpref,
    hasTruthfulSuitStrength,
    hasTruthfulBetlShape,
    hasTruthfulSansShape,
    estimateSansPower,
    countTrumpTricks,
    evaluateFollowRezoni,
    createEmptyVoidSuits,
    recordObservedVoids,
    reconstructVoidSuits,
    sampleConditionedHands,
    normalizeLoadedMatchPayload
  };
});
