/* The New Nurse - geographic zones and proximity dispatch.
 * Loaded before app.js; exposes window.TNNGeo.
 * Replace the ZONES table with real GIS boundaries in production.
 */
(function (global) {
  'use strict';

  const GOVERNORATES = [
    { id: 'cairo',      name_en: 'Cairo',      name_ar: 'القاهرة' },
    { id: 'giza',       name_en: 'Giza',       name_ar: 'الجيزة' },
    { id: 'alexandria', name_en: 'Alexandria', name_ar: 'الإسكندرية' },
    { id: 'qalyubia',   name_en: 'Qalyubia',   name_ar: 'القليوبية' },
    { id: 'dakahlia',   name_en: 'Dakahlia',   name_ar: 'الدقهلية' }
  ];

  const ZONES = [
    { id: 'cairo-nasr',       governorateId: 'cairo',      name_en: 'Nasr City',       name_ar: 'مدينة نصر',   lat: 30.0511, lng: 31.3656, radiusKm: 9 },
    { id: 'cairo-maadi',      governorateId: 'cairo',      name_en: 'Maadi',           name_ar: 'المعادي',     lat: 29.9603, lng: 31.2569, radiusKm: 8 },
    { id: 'cairo-heliopolis', governorateId: 'cairo',      name_en: 'Heliopolis',      name_ar: 'مصر الجديدة', lat: 30.0910, lng: 31.3220, radiusKm: 8 },
    { id: 'giza-dokki',       governorateId: 'giza',       name_en: 'Dokki',           name_ar: 'الدقي',       lat: 30.0380, lng: 31.2120, radiusKm: 7 },
    { id: 'giza-haram',       governorateId: 'giza',       name_en: 'Haram',           name_ar: 'الهرم',       lat: 29.9900, lng: 31.1800, radiusKm: 9 },
    { id: 'alex-montaza',     governorateId: 'alexandria', name_en: 'Montaza',         name_ar: 'المنتزة',     lat: 31.2880, lng: 30.0150, radiusKm: 10 },
    { id: 'alex-smouha',      governorateId: 'alexandria', name_en: 'Smouha',          name_ar: 'سموحة',       lat: 31.2150, lng: 29.9500, radiusKm: 9 },
    { id: 'qalyubia-shubra',  governorateId: 'qalyubia',   name_en: 'Shubra El Kheima',name_ar: 'شبرا الخيمة', lat: 30.1280, lng: 31.2420, radiusKm: 9 },
    { id: 'dakahlia-mansoura',governorateId: 'dakahlia',   name_en: 'Mansoura',        name_ar: 'المنصورة',    lat: 31.0400, lng: 31.3800, radiusKm: 10 }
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

  // Nearest zone whose radius contains the point; falls back to the nearest zone overall.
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
    const age = maxAgeMs || 15 * 60 * 1000;
    return Boolean(updatedAt) && (Date.now() - Number(updatedAt)) <= age;
  }

  function busyNurseIds(db) {
    const busy = new Set();
    for (const request of db.requests) {
      if (request.status === 'assigned' && request.nurseId) busy.add(request.nurseId);
    }
    return busy;
  }

  // Nearest approved nurse in the same zone, fresh GPS, not already assigned.
  function nearestAvailableNurse(db, zoneId, point, maxAgeMs) {
    if (!zoneId || !point) return null;
    const busy = busyNurseIds(db);
    let best = null;

    for (const nurse of db.nurses) {
      if (nurse.status !== 'approved') continue;
      if (!nurse.location) continue;
      if (nurse.zoneId !== zoneId) continue;
      if (!isFreshLocation(nurse.locationUpdatedAt, maxAgeMs)) continue;
      if (busy.has(nurse.id)) continue;

      const distanceKm = haversineKm(
        Number(point.lat), Number(point.lng),
        Number(nurse.location.lat), Number(nurse.location.lng)
      );
      if (!best || distanceKm < best.distanceKm) best = { nurse, distanceKm };
    }
    return best;
  }

  // Mutates request: sets zone/governorate and assigns nearest nurse if found.
  function dispatchRequest(db, request, maxAgeMs) {
    if (!request || !request.gps) return null;

    const zoneInfo = zoneForPoint(request.gps);
    if (!zoneInfo) {
      request.status = 'open';
      request.nurseId = null;
      return null;
    }
    request.zoneId = zoneInfo.zone.id;
    request.governorateId = zoneInfo.zone.governorateId;

    const match = nearestAvailableNurse(db, request.zoneId, request.gps, maxAgeMs);
    if (match) {
      request.status = 'assigned';
      request.nurseId = match.nurse.id;
      request.assignedAt = Date.now();
      return match;
    }
    request.status = 'open';
    request.nurseId = null;
    return null;
  }

  global.TNNGeo = {
    GOVERNORATES, ZONES,
    haversineKm, zoneById, governorateById, zoneForPoint,
    isFreshLocation, nearestAvailableNurse, dispatchRequest
  };
})(window);