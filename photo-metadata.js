'use strict';

const cameraTags = ['Make','Model','LensModel','FocalLength','FocalLengthIn35mmFormat','FNumber','ExposureTime',
  'ISO','PhotographicSensitivity','DateTimeOriginal','CreateDate','OffsetTimeOriginal','ExifImageWidth','ExifImageHeight'];

function cleanCameraText(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]+/g,' ').trim().slice(0,120) : '';
}

function formatPhotoMetadata(tags = {}) {
  const make = cleanCameraText(tags.Make);
  const model = cleanCameraText(tags.Model);
  const lens = cleanCameraText(tags.LensModel) || (tags.FocalLengthIn35mmFormat > 0 ? tags.FocalLengthIn35mmFormat + ' mm 等效' : '');
  const date = cleanCameraText(tags.DateTimeOriginal || tags.CreateDate);
  const device = model && make && !model.toLowerCase().startsWith(make.toLowerCase()) ? make + ' ' + model : model || make;
  const settings = [];
  if (tags.FocalLength > 0) settings.push(Number(Number(tags.FocalLength).toFixed(1)) + ' mm');
  if (tags.FNumber > 0) settings.push('ƒ/' + Number(Number(tags.FNumber).toFixed(2)));
  if (tags.ExposureTime > 0) {
    const seconds = Number(tags.ExposureTime);
    settings.push((seconds < 1 ? '1/' + Math.round(1/seconds) : Number(seconds.toFixed(2))) + ' s');
  }
  const iso = tags.ISO || tags.PhotographicSensitivity;
  if (iso > 0) settings.push('ISO ' + iso);
  if (tags.ExifImageWidth > 0 && tags.ExifImageHeight > 0) settings.push(tags.ExifImageWidth + ' × ' + tags.ExifImageHeight);
  return {
    device,
    lens,
    settings:settings.join('  ·  '),
    date:date.replace(/^(\d{4}):(\d{2}):(\d{2})/,'$1-$2-$3') +
      (date && tags.OffsetTimeOriginal ? ' ' + cleanCameraText(tags.OffsetTimeOriginal) : '')
  };
}

async function readPhotoMetadata(blob) {
  const tags = await exifr.parse(blob,{pick:cameraTags,gps:false,reviveValues:false});
  return formatPhotoMetadata(tags || {});
}
