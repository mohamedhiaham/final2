/* The New Nurse - geographic zones, governorates, and proximity ranking.
 * Loaded before app.js; exposes window.TNNGeo.
 */
(function (global) {
  'use strict';

  const GOVERNORATES = [
    { id: 'cairo',      name_en: 'Cairo',      name_ar: 'القاهرة' },
    { id: 'giza',       name_en: 'Giza',       name_ar: 'الجيزة' },
    { id: 'alexandria', name_en: 'Alexandria', name_ar: 'الإسكندرية' },
    { id: 'qalyubia',   name_en: 'Qalyubia',   name_ar: 'القليوبية' },
    { id: 'dakahlia',   name_en: 'Dakahlia',   name_ar: 'الدقهلية' },
    { id: 'sharqia',    name_en: 'Sharqia',    name_ar: 'الشرقية' }
  ];

  const ZONES = [
    { id: 'cairo-nasr',        governorateId: 'cairo',      name_en: 'Nasr City',        name_ar: 'مدينة نصر',      lat: 30.0511, lng: 31.3656, radiusKm: 9 },
    { id: 'cairo-maadi',       governorateId: 'cairo',      name_en: 'Maadi',            name_ar: 'المعادي',        lat: 29.9603, lng: 31.2569, radiusKm: 8 },
    { id: 'cairo-heliopolis',  governorateId: 'cairo',      name_en: 'Heliopolis',       name_ar: 'مصر الجديدة',    lat: 30.0910, lng: 31.3220, radiusKm: 8 },
    { id: 'cairo-tagammoa',    governorateId: 'cairo',      name_en: 'New Cairo',        name_ar: 'التجمع الخامس',  lat: 30.0074, lng: 31.4913, radiusKm: 12 },
    { id: 'giza-dokki',        governorateId: 'giza',       name_en: 'Dokki',            name_ar: 'الدقي',          lat: 30.0380, lng: 31.2120, radiusKm: 7 },
    { id: 'giza-haram',        governorateId: 'giza',       name_en: 'Haram',            name_ar: 'الهرم',          lat: 29.9900, lng: 31.1800, radiusKm: 9 },
    { id: 'giza-october',      governorateId: 'giza',       name_en: '6th of October',   name_ar: 'السادس من أكتوبر',lat: 29.9611, lng: 30.9296, radiusKm: 14 },
    { id: 'alex-montaza',      governorateId: 'alexandria', name_en: 'Montaza',          name_ar: 'المنتزة',        lat: 31.2880, lng: 30.0150, radiusKm: 10 },
    { id: 'alex-smouha',       governorateId: 'alexandria', name_en: 'Smouha',           name_ar: 'سموحة',          lat: 31.2150, lng: 29.9500, radiusKm: 9 },
    { id: 'qalyubia-shubra',   governorateId: 'qalyubia',   name_en: 'Shubra El Kheima', name_ar: 'شبرا الخيمة',    lat: 30.1280, lng: 31.2420, radiusKm: 9 },
    { id: 'dakahlia-mansoura', governorateId: 'dakahlia',   name_en: 'Mansoura',         name_ar: 'المنصورة',       lat: 31.0400, lng: 31.3800, radiusKm: 10 },
    { id: 'sharqia-zagazig',   governorateId: 'sharqia',    name_en: 'Zagazig',          name_ar: 'الزقازيق',       lat: 30.5877, lng: 31.5020, radiusKm: 10 }
  ];

  const EARTH_RADIUS_KM = 6371;

  function toRad(deg) { return deg * Math.PI / 180; }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function zoneById(id) { return ZONES.find(z => z.id === id) || null; }
  function governorateById(id) { return GOVERNORATES.find(g => g.id === id) || null; }

  function zoneForPoint(point) {
    if (!point || typeof point !== 'object') return null;
    const lat = Number(point.lat);
    const lng = Number(point.lng);
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;

    let nearest = null;
    let inside = null;
    for (const zone of ZONES) {
      const distanceKm = haversineKm(lat, lng, zone.lat, zone.lng);
      const candidate = { zone, distanceKm, inside: distanceKm <= zone.radiusKm };
      if (!nearest || distanceKm < nearest.distanceKm) nearest = candidate;
      if (candidate.inside && (!inside || distanceKm < inside.distanceKm)) inside = candidate;
    }
    return inside || nearest;
  }

  function isFreshLocation(updatedAt, maxAgeMs) {
    const age = maxAgeMs || 60 * 60 * 1000;
    return Boolean(updatedAt) && (Date.now() - Number(updatedAt)) <= age;
  }

  function busyNurseIds(db) {
    const busy = new Set();
    for (const request of db.requests) {
      if (request.status === 'assigned' && request.nurseId) busy.add(request.nurseId);
    }
    return busy;
  }

  // Ranks nurses by: (1) same zone, (2) same governorate, (3) distance in km.
  function rankNursesForPoint(db, point, options) {
    const opts = options || {};
    if (!point) return [];
    const zoneInfo = zoneForPoint(point);
    const targetZoneId = opts.zoneId || (zoneInfo ? zoneInfo.zone.id : '');
    const targetGovId = opts.governorateId || (zoneInfo ? zoneInfo.zone.governorateId : '');
    const busy = busyNurseIds(db);

    return db.nurses
      .filter(n => n.status === 'approved' && n.location && !n.crimBlocked)
      .map(nurse => {
        const nZone = nurse.zoneId ? zoneById(nurse.zoneId) : zoneForPoint(nurse.location)?.zone || null;
        const nGovId = nZone ? nZone.governorateId : '';
        const sameZone = Boolean(targetZoneId && nurse.zoneId === targetZoneId);
        const sameGov = Boolean(targetGovId && nGovId === targetGovId);
        const distanceKm = haversineKm(
          Number(point.lat), Number(point.lng),
          Number(nurse.location.lat), Number(nurse.location.lng)
        );
        const tier = sameZone ? 0 : (sameGov ? 1 : 2);
        return {
          nurse,
          zone: nZone,
          governorate: nGovId ? governorateById(nGovId) : null,
          sameZone,
          sameGov,
          distanceKm,
          tier,
          isBusy: busy.has(nurse.id),
          freshLocation: isFreshLocation(nurse.locationUpdatedAt, opts.maxAgeMs)
        };
      })
      .sort((a, b) =>
        a.tier - b.tier ||
        Number(a.isBusy) - Number(b.isBusy) ||
        a.distanceKm - b.distanceKm
      );
  }

  // Classifies a request's zone/governorate WITHOUT auto-assigning a nurse.
  // Nurses must explicitly accept open requests.
  function classifyRequestLocation(request) {
    if (!request || !request.gps) return null;
    const zoneInfo = zoneForPoint(request.gps);
    if (!zoneInfo) return null;
    request.zoneId = zoneInfo.zone.id;
    request.governorateId = zoneInfo.zone.governorateId;
    return zoneInfo;
  }

  function rankOpenRequestsForNurse(db, nurse) {
    const busy = busyNurseIds(db);
    const nurseZone = nurse.zoneId ? zoneById(nurse.zoneId) : (nurse.location ? zoneForPoint(nurse.location)?.zone : null);
    const nurseGovId = nurseZone ? nurseZone.governorateId : '';

    return db.requests
      .filter(r => r.status === 'open')
      .map(request => {
        const sameZone = Boolean(nurseZone && request.zoneId === nurseZone.id);
        const sameGov = Boolean(nurseGovId && request.governorateId === nurseGovId);
        const distanceKm = (nurse.location && request.gps)
          ? haversineKm(Number(nurse.location.lat), Number(nurse.location.lng), Number(request.gps.lat), Number(request.gps.lng))
          : 9999;
        const tier = sameZone ? 0 : (sameGov ? 1 : 2);
        const urgencyRank = request.urgency === 'urgent' ? 0 : 1;
        return { request, sameZone, sameGov, distanceKm, tier, urgencyRank };
      })
      .filter(item => !nurseZone || item.tier <= 1)
      .sort((a, b) =>
        a.tier - b.tier ||
        a.urgencyRank - b.urgencyRank ||
        a.distanceKm - b.distanceKm
      );
  }

  global.TNNGeo = {
    GOVERNORATES,
    ZONES,
    haversineKm,
    zoneById,
    governorateById,
    zoneForPoint,
    isFreshLocation,
    busyNurseIds,
    rankNursesForPoint,
    classifyRequestLocation,
    rankOpenRequestsForNurse
  };
})(window);