/**
 * Amazon Review Scraper — Console Pilot batch version.
 *
 * Required return shape (consumed by background.js batch runner):
 *   { status: "success"|"no_data"|"error", message: string, data: { reviews[], reviewCount, filename, asin, marketplace } }
 *
 * The extension navigates to the row URL before injecting this script,
 * then awaits the resolved result and handles CSV download itself.
 * Do NOT call downloadCsv() here — return reviews in data.reviews instead.
 */
result = (async () => {

  // =========================
  // ROW CONTEXT (from extension)
  // =========================
  const ROW_CTX = window.__SCRAPY_BUDDY_ROW__ || { row: {}, rowIndex: 0, totalRows: 1 };
  const rowLabel = `[row ${ROW_CTX.rowIndex + 1}/${ROW_CTX.totalRows}]`;

  // =========================
  // SETTINGS
  // =========================
  const SETTINGS = {
    maxPagesPerStar: 10,
    delayMs: 1200,
    filenamePrefix: 'amazon_reviews',
    starOrder: ['five_star', 'four_star', 'three_star', 'two_star', 'one_star'],
    onlyCurrentMarketplaceRegion: true,
    stopBucketWhenNoNewRows: true,
    verbose: true,
  };

  // =========================
  // REGION / DOMAIN MAPPING
  // =========================
  const REGION_CONFIG = {
    aliases: {
      us: 'us', usa: 'us', 'united states': 'us',
      uk: 'uk', gb: 'uk', 'united kingdom': 'uk', 'great britain': 'uk', england: 'uk',
      germany: 'de', de: 'de', deutschland: 'de',
      france: 'fr', fr: 'fr',
      italy: 'it', it: 'it',
      netherlands: 'nl', nl: 'nl', holland: 'nl',
      poland: 'pl', pl: 'pl',
      belgium: 'be', be: 'be',
      canada: 'ca', ca: 'ca',
      spain: 'es', es: 'es',
    },
    domains: {
      us: 'www.amazon.com',
      uk: 'www.amazon.co.uk',
      de: 'www.amazon.de',
      fr: 'www.amazon.fr',
      it: 'www.amazon.it',
      nl: 'www.amazon.nl',
      pl: 'www.amazon.pl',
      be: 'www.amazon.com.be',
      ca: 'www.amazon.ca',
      es: 'www.amazon.es',
    },
    reviewRegionText: {
      us: 'United States',
      uk: 'United Kingdom',
      de: 'Germany',
      fr: 'France',
      it: 'Italy',
      nl: 'Netherlands',
      pl: 'Poland',
      be: 'Belgium',
      ca: 'Canada',
      es: 'Spain',
    },
  };

  // =========================
  // UTILS
  // =========================
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const log = (...args) => SETTINGS.verbose && console.log(rowLabel, ...args);
  const warn = (...args) => console.warn(rowLabel, ...args);
  const errlog = (...args) => console.error(rowLabel, ...args);

  const safeText = (node, selector) => {
    try { return node.querySelector(selector)?.textContent?.trim() || ''; }
    catch { return ''; }
  };

  const currentHost = () => location.hostname.toLowerCase();

  const getMarketplaceCodeFromHost = () => {
    const host = currentHost();
    const hit = Object.entries(REGION_CONFIG.domains).find(([, domain]) => host === domain);
    return hit ? hit[0] : '';
  };

  const getMarketplaceRegionText = () => {
    const code = getMarketplaceCodeFromHost();
    return REGION_CONFIG.reviewRegionText[code] || '';
  };

  const getAsin = () => {
    const path = location.pathname || '';
    let m = path.match(/\/product-reviews\/([A-Z0-9]{10})/i);
    if (m) return m[1].toUpperCase();
    m = path.match(/\/dp\/([A-Z0-9]{10})/i);
    if (m) return m[1].toUpperCase();
    m = path.match(/\/gp\/product\/([A-Z0-9]{10})/i);
    if (m) return m[1].toUpperCase();
    return '';
  };

  const parseRegionFromDateLine = (dateLine) => {
    const m = (dateLine || '').match(/Reviewed in\s+(.*?)\s+on\s+/i);
    return m ? m[1].replace(/^the\s+/i, '').trim() : '';
  };

  const parseRatingNumber = (ratingAlt) => {
    const m = (ratingAlt || '').match(/([0-9]+(?:\.[0-9]+)?)/);
    return m ? m[1] : '';
  };

  const parseBadge = (node) => {
    const verified = node.querySelector('[data-hook="avp-badge"]')?.textContent?.trim();
    if (verified) return verified;
    const vine = node.querySelector('[data-hook="vine-review-badge"]')?.textContent?.trim();
    if (vine) return vine;
    const stripText = node.querySelector('.review-format-strip')?.textContent || '';
    if (/Verified Purchase/i.test(stripText)) return 'Verified Purchase';
    if (/Vine Customer Review/i.test(stripText)) return 'Vine Customer Review';
    return '';
  };

  const extractTitleSafely = (node) => {
    const titleNode = node.querySelector('[data-hook="review-title"]');
    if (!titleNode) return '';
    const isRatingText = (text) => /out of 5 stars/i.test((text || '').replace(/\s+/g, ' ').trim());
    const spanTexts = Array.from(titleNode.querySelectorAll('span'))
      .map((s) => (s.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const nonRatingSpans = spanTexts.filter((t) => !isRatingText(t));
    if (nonRatingSpans.length) return nonRatingSpans[nonRatingSpans.length - 1];
    const clone = titleNode.cloneNode(true);
    Array.from(clone.querySelectorAll('span')).forEach((span) => {
      if (isRatingText((span.textContent || '').replace(/\s+/g, ' ').trim())) span.remove();
    });
    clone.querySelectorAll('.a-icon-alt, i, svg').forEach((el) => el.remove());
    const fallback = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    return fallback && !isRatingText(fallback) ? fallback : '';
  };

  const firstReviewId = () => document.querySelector('li[data-hook="review"]')?.id || '';
  const getReviewIds = () => Array.from(document.querySelectorAll('li[data-hook="review"]')).map((el) => el.id).filter(Boolean);
  const getReviewCount = () => document.querySelectorAll('li[data-hook="review"]').length;

  const waitForFirstReviewChange = async (oldId, tries = 30, interval = 400) => {
    for (let i = 0; i < tries; i++) {
      await sleep(interval);
      const cur = firstReviewId();
      if (cur && cur !== oldId) return true;
    }
    return false;
  };

  const waitForReviewCountIncrease = async (oldCount, tries = 30, interval = 400) => {
    for (let i = 0; i < tries; i++) {
      await sleep(interval);
      if (getReviewCount() > oldCount) return true;
    }
    return false;
  };

  const waitForReviewIdsChangeOrIncrease = async (oldIds = [], tries = 30, interval = 400) => {
    const oldSet = new Set(oldIds);
    for (let i = 0; i < tries; i++) {
      await sleep(interval);
      const curIds = getReviewIds();
      if (curIds.length > oldIds.length) return true;
      if (curIds.some((id) => !oldSet.has(id))) return true;
    }
    return false;
  };

  const waitForReviewsToExist = async (tries = 30, interval = 400) => {
    for (let i = 0; i < tries; i++) {
      await sleep(interval);
      if (document.querySelectorAll('li[data-hook="review"]').length > 0) return true;
    }
    return false;
  };

  const ensureSortMostRecent = async () => {
    const sortSelect = document.querySelector('select[data-hook="review-sort"]');
    if (sortSelect && sortSelect.value !== 'recent') {
      log('Changing sort to recent...');
      sortSelect.value = 'recent';
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(1800);
    }
  };

  const hasZeroReviewsMessageForRegion = (targetRegion) => {
    if (!targetRegion) return false;
    const text = document.body.innerText || '';
    const escaped = targetRegion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [
      new RegExp(`There are\\s+0\\s+reviews\\s+from\\s+${escaped}`, 'i'),
      new RegExp(`0\\s+reviews\\s+from\\s+${escaped}`, 'i'),
    ].some((re) => re.test(text));
  };

  const activeStarBucketText = () => {
    const m = (document.body.innerText || '').match(/FILTERED BY\s+([1-5])\s*star/i);
    return m ? `${m[1]} star` : '';
  };

  const mapStarParamToPretty = (star) => {
    const m = { five_star: '5 star', four_star: '4 star', three_star: '3 star', two_star: '2 star', one_star: '1 star' };
    return m[star] || star;
  };

  const extractMainProductRating = () => {
    for (const sel of ['#acrPopover', 'span[data-hook="rating-out-of-text"]', '.averageStarRatingNumerical', '[data-hook="cr-average-stars-rating-text"]', '.a-icon-alt']) {
      const el = document.querySelector(sel);
      const txt = el?.textContent?.trim() || el?.getAttribute?.('title') || '';
      const m = txt.match(/([0-9]+(?:\.[0-9]+)?)\s*out of\s*5/i);
      if (m) return { rawText: txt, rating: m[1] };
    }
    return { rawText: '', rating: '' };
  };

  const extractMainProductRatingCount = () => {
    for (const sel of ['#acrCustomerReviewText', '[data-hook="total-review-count"]', '.totalReviewCount']) {
      const el = document.querySelector(sel);
      const txt = el?.textContent?.trim() || '';
      const m = txt.replace(/,/g, '').match(/([0-9]+)/);
      if (m) return { rawText: txt, ratingCount: m[1] };
    }
    return { rawText: '', ratingCount: '' };
  };

  const clickStarFilter = async (star) => {
    const candidates = Array.from(document.querySelectorAll(`a[href*="filterByStar=${star}"]`));
    const link = candidates.find((a) => a.offsetParent !== null) || candidates[0] || null;
    if (!link) {
      warn(`Could not find star filter link for ${star}. Skipping.`);
      return false;
    }
    const old = firstReviewId();
    link.click();
    const changed = await waitForFirstReviewChange(old);
    if (!changed) await sleep(1200);
    await ensureSortMostRecent();
    await waitForReviewsToExist(10, 300).catch(() => {});
    return true;
  };

  const getShowMoreButton = () => {
    const candidates = [
      'a[data-hook="show-more-button"]',
      '#a-autoid-30-announce',
      'a.a-button-text[data-hook="show-more-button"]',
      'a[href*="/product-reviews/"][data-reviews-state-param*="shouldAppend"]',
      'a[data-reviews-state-param*="nextPageToken"]',
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) return el;
    }
    return Array.from(document.querySelectorAll('a')).find((a) => {
      const txt = (a.textContent || '').replace(/\s+/g, ' ').trim();
      return /show\s+\d+\s+more\s+reviews/i.test(txt) || /show\s+more\s+reviews/i.test(txt);
    }) || null;
  };

  const clickShowMoreReviews = async () => {
    const btn = getShowMoreButton();
    if (!btn) return false;
    const oldIds = getReviewIds();
    const oldCount = oldIds.length;
    log('Clicking show-more:', (btn.textContent || '').trim());
    btn.click();
    const changed = await waitForReviewCountIncrease(oldCount, 20, 400) || await waitForReviewIdsChangeOrIncrease(oldIds, 20, 400);
    if (!changed) await sleep(1500);
    return true;
  };

  const clickNextPage = async () => {
    const next = document.querySelector('#cm_cr-pagination_bar > ul > li.a-last > a') || document.querySelector('li.a-last > a');
    if (!next) return false;
    const old = firstReviewId();
    next.click();
    const changed = await waitForFirstReviewChange(old);
    await sleep(700);
    return changed;
  };

  const advanceReviews = async () => {
    if (await clickShowMoreReviews()) return true;
    if (await clickNextPage()) return true;
    return false;
  };

  const extractReviewsFromDom = (asin, targetRegion, starFilter, productMeta) => {
    const marketplace = currentHost();
    return Array.from(document.querySelectorAll('li[data-hook="review"]'))
      .map((node) => {
        try {
          const reviewId = (node.id || '').trim();
          if (!reviewId) return null;
          const ratingAlt =
            node.querySelector('[data-hook="review-star-rating"] .a-icon-alt')?.textContent?.trim() ||
            node.querySelector('[data-hook="cmps-review-star-rating"] .a-icon-alt')?.textContent?.trim() ||
            node.querySelector('.a-icon-alt')?.textContent?.trim() || '';
          const dateLine = safeText(node, '[data-hook="review-date"]');
          const region = parseRegionFromDateLine(dateLine);
          const titleNode = node.querySelector('[data-hook="review-title"]');
          const reviewUrlRel = titleNode?.getAttribute('href') || '';
          return {
            ReviewID: reviewId,
            ProductCode: asin,
            Review: node.querySelector('[data-hook="review-body"] span')?.textContent?.trim() || node.querySelector('[data-hook="review-body"]')?.textContent?.trim() || '',
            Date: dateLine,
            Title: extractTitleSafely(node),
            Rating: parseRatingNumber(ratingAlt),
            Badge: parseBadge(node),
            UserName: safeText(node, '.a-profile-name'),
            ReviewURL: reviewUrlRel ? new URL(reviewUrlRel, location.origin).toString() : '',
            Region: region,
            StarFilter: starFilter,
            Marketplace: marketplace,
            MainProductRating: productMeta.mainRating || '',
            MainProductRatingCount: productMeta.mainRatingCount || '',
          };
        } catch (e) {
          warn('Failed to parse review node:', e);
          return null;
        }
      })
      .filter(Boolean)
      .filter((r) => !SETTINGS.onlyCurrentMarketplaceRegion || !targetRegion || r.Region === targetRegion);
  };

  // =========================
  // MAIN
  // =========================
  const asin = getAsin();
  if (!asin) {
    errlog('No ASIN found on this page:', location.href);
    return {
      status: 'error',
      message: 'No ASIN found on page. Expected an Amazon product-reviews or product page.',
      data: { reviews: [], reviewCount: 0, asin: '', marketplace: currentHost(), filename: '' },
    };
  }

  const marketplaceCode = getMarketplaceCodeFromHost();
  const targetRegion = getMarketplaceRegionText();

  log('ASIN:', asin, '| Host:', currentHost(), '| Region:', targetRegion || '(not detected)');

  const productMeta = {
    mainRating: extractMainProductRating().rating,
    mainRatingCount: extractMainProductRatingCount().ratingCount,
  };

  const allRows = [];
  const seen = new Set();

  // Suggested filename returned to extension for chrome.downloads (no .csv extension)
  const filename = `amazon_reviews_${asin}_${marketplaceCode || 'unknown'}`;

  try {
    await ensureSortMostRecent();

    for (const star of SETTINGS.starOrder) {
      try {
        log(`\n===== STAR BUCKET: ${star} (${mapStarParamToPretty(star)}) =====`);

        const movedToStar = await clickStarFilter(star);
        if (!movedToStar) {
          log(`Skipping ${star}: filter could not be applied.`);
          continue;
        }

        await sleep(SETTINGS.delayMs);

        if (SETTINGS.onlyCurrentMarketplaceRegion && targetRegion && hasZeroReviewsMessageForRegion(targetRegion)) {
          log(`No reviews for region "${targetRegion}" in bucket ${star}. Skipping.`);
          continue;
        }

        const activeText = activeStarBucketText();
        if (activeText) log('Active filter on page:', activeText);

        for (let page = 1; page <= SETTINGS.maxPagesPerStar; page++) {
          try {
            const rows = extractReviewsFromDom(asin, targetRegion, star, productMeta);
            let newCount = 0;
            for (const r of rows) {
              if (!seen.has(r.ReviewID)) {
                seen.add(r.ReviewID);
                allRows.push(r);
                newCount++;
              }
            }

            log(`Star=${star} Page=${page}: parsed=${rows.length} new=${newCount} total=${allRows.length}`);

            if (SETTINGS.stopBucketWhenNoNewRows && newCount === 0) {
              log('No new reviews, stopping this star bucket.');
              break;
            }

            if (page >= SETTINGS.maxPagesPerStar) break;

            await sleep(SETTINGS.delayMs);

            const moved = await advanceReviews();
            if (!moved) {
              log('No next page / show-more available, stopping this star bucket.');
              break;
            }

            await sleep(SETTINGS.delayMs);
          } catch (pageErr) {
            errlog(`Error on star=${star}, page=${page}:`, pageErr);
            break;
          }
        }
      } catch (starErr) {
        errlog(`Error processing star bucket ${star}:`, starErr);
        continue;
      }
    }
  } catch (fatalErr) {
    errlog('Fatal scraper error:', fatalErr);
    return {
      status: 'error',
      message: `Fatal error: ${fatalErr.message || String(fatalErr)}`,
      data: { reviews: allRows, reviewCount: allRows.length, asin, marketplace: marketplaceCode, filename },
    };
  }

  log(`\nDONE. Total unique reviews: ${allRows.length}`);

  if (allRows.length === 0) {
    return {
      status: 'no_data',
      message: `No reviews collected for ASIN ${asin} (${marketplaceCode || currentHost()})`,
      data: { reviews: [], reviewCount: 0, asin, marketplace: marketplaceCode, filename },
    };
  }

  return {
    status: 'success',
    message: `Collected ${allRows.length} review(s) for ASIN ${asin} (${marketplaceCode || currentHost()})`,
    data: {
      reviews: allRows,
      reviewCount: allRows.length,
      asin,
      marketplace: marketplaceCode,
      filename,
    },
  };

})();
