// ============================================================================
//  ORIGINAL (interim-report) VERSION — IIT-BHU campus, 2016 / 2020 / 2025
//  Kept unchanged for reference; the mine study is in mine_vegetation_change.js.
//  Needs a polygon drawn in the Code Editor and imported as `geometry`.
// ============================================================================

// =====================
// 1. AOI
// =====================
var aoi = geometry;
Map.centerObject(aoi, 15);

// =====================
// 2. CLOUD MASK
// =====================
function maskS2clouds(image) {

  var qa = image.select('QA60');

  var cloudBitMask = 1 << 10;
  var cirrusBitMask = 1 << 11;

  var mask = qa.bitwiseAnd(cloudBitMask).eq(0)
      .and(qa.bitwiseAnd(cirrusBitMask).eq(0));

  return image.updateMask(mask);
}

// =====================
// 3. ADD EVI
// =====================
function addEVI(image) {

  var nir = image.select('B8').divide(10000);
  var red = image.select('B4').divide(10000);
  var blue = image.select('B2').divide(10000);

  var evi = nir.subtract(red)
    .multiply(2.5)
    .divide(
      nir.add(red.multiply(6))
         .subtract(blue.multiply(7.5))
         .add(1)
    )
    .rename('EVI');

  return image.addBands(evi);
}

// =====================
// 4. ADD SAVI
// =====================
function addSAVI(image) {

  var nir = image.select('B8').divide(10000);
  var red = image.select('B4').divide(10000);

  var savi = nir.subtract(red)
    .multiply(1.5)
    .divide(
      nir.add(red).add(0.5)
    )
    .rename('SAVI');

  return image.addBands(savi);
}

// =====================
// 5. VEGETATION FUNCTION
// =====================
function getVegetationData(year) {

  var start = ee.Date.fromYMD(year, 6, 1);
  var end   = ee.Date.fromYMD(year, 9, 30);

  var collection = ee.ImageCollection("COPERNICUS/S2_HARMONIZED")
    .filterBounds(aoi)
    .filterDate(start, end)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 20))
    .map(maskS2clouds);

  // fallback check
  var image = ee.Image(
    ee.Algorithms.If(
      collection.size().gt(0),
      collection.mean().clip(aoi),
      ee.Image.constant(0)
        .rename(['B2'])
        .addBands(ee.Image.constant(0).rename(['B4']))
        .addBands(ee.Image.constant(0).rename(['B8']))
    )
  );

  // add vegetation indices
  image = addEVI(image);
  image = addSAVI(image);

  // NDVI
  var ndvi = image
    .normalizedDifference(['B8', 'B4'])
    .rename('NDVI');

  ndvi = ndvi.focal_mean({
    radius: 30,
    units: 'meters'
  });

  // EVI
  var evi = image.select('EVI')
    .focal_mean({
      radius: 30,
      units: 'meters'
    });

  // SAVI
  var savi = image.select('SAVI')
    .focal_mean({
      radius: 30,
      units: 'meters'
    });

  return ndvi
    .addBands(evi)
    .addBands(savi)
    .set('year', year)
    .set('system:time_start', start.millis());
}

// =====================
// 6. YEARS
// =====================
var years = ee.List([2016, 2020, 2025]);

// =====================
// 7. COLLECTION
// =====================
var col = ee.ImageCollection(
  years.map(function(y) {
    return getVegetationData(y);
  })
);

print("Vegetation Collection:", col);

// =====================
// 8. NDVI CHART
// =====================
var ndviChart = ui.Chart.image.series({
  imageCollection: col.select('NDVI'),
  region: aoi,
  reducer: ee.Reducer.mean(),
  scale: 10
}).setOptions({
  title: 'NDVI Trend',
  vAxis: {title: 'NDVI'},
  hAxis: {title: 'Year'},
  lineWidth: 2,
  pointSize: 5
});

print(ndviChart);

// =====================
// 9. EVI CHART
// =====================
var eviChart = ui.Chart.image.series({
  imageCollection: col.select('EVI'),
  region: aoi,
  reducer: ee.Reducer.mean(),
  scale: 10
}).setOptions({
  title: 'EVI Trend',
  vAxis: {title: 'EVI'},
  hAxis: {title: 'Year'},
  lineWidth: 2,
  pointSize: 5
});

print(eviChart);

// =====================
// 10. SAVI CHART
// =====================
var saviChart = ui.Chart.image.series({
  imageCollection: col.select('SAVI'),
  region: aoi,
  reducer: ee.Reducer.mean(),
  scale: 10
}).setOptions({
  title: 'SAVI Trend',
  vAxis: {title: 'SAVI'},
  hAxis: {title: 'Year'},
  lineWidth: 2,
  pointSize: 5
});

print(saviChart);

// =====================
// 11. CHANGE FUNCTION
// =====================
function showChange(year) {

  Map.layers().reset();

  var prevYear;

  if (year === 2020) {
    prevYear = 2016;
  }

  if (year === 2025) {
    prevYear = 2020;
  }

  var current = col.filter(
    ee.Filter.eq('year', year)
  ).first();

  var prev = col.filter(
    ee.Filter.eq('year', prevYear)
  ).first();

  // NDVI
  var currNDVI = current.select('NDVI');
  var prevNDVI = prev.select('NDVI');

  // EVI + SAVI
  var currEVI = current.select('EVI');
  var currSAVI = current.select('SAVI');

  // vegetation
  var currGreen = currNDVI.gt(0.3);
  var prevGreen = prevNDVI.gt(0.3);

  // deforestation
  var deforestation =
    prevGreen.and(currGreen.not());

  // afforestation
 // NDVI increase
var ndviIncrease =
    currNDVI.subtract(prevNDVI).gt(0.12);

// current vegetation should already be decent
var strongNDVI =
    currNDVI.gt(0.38);

// healthy vegetation
var strongEVI =
    currEVI.gt(0.20);

// soil-adjusted vegetation
var strongSAVI =
    currSAVI.gt(0.18);

// final afforestation
var afforestation =
    ndviIncrease
      .and(strongNDVI)
      .and(strongEVI)
      .and(strongSAVI);

// remove noise
afforestation = afforestation
  .selfMask()
  .connectedPixelCount(25, true)
  .gte(4);

  // =====================
  // VISUALIZATION
  // =====================

  Map.addLayer(
    currGreen.updateMask(currGreen),
    {
      palette: ['green']
    },
    'Vegetation'
  );

  Map.addLayer(
    afforestation.updateMask(afforestation),
    {
      palette: ['blue']
    },
    'Afforestation'
  );

  Map.addLayer(
    deforestation.updateMask(deforestation),
    {
      palette: ['red']
    },
    'Deforestation'
  );

  Map.addLayer(
    aoi,
    {
      color: 'black',
      opacity: 0.25
    },
    'AOI'
  );

  print('Change from', prevYear, 'to', year);

  // =====================
  // AREA
  // =====================
  var pixelArea = ee.Image.pixelArea();

  var defArea = deforestation
    .multiply(pixelArea)
    .reduceRegion({
      reducer: ee.Reducer.sum(),
      geometry: aoi,
      scale: 10,
      maxPixels: 1e9
    });

  var affArea = afforestation
    .multiply(pixelArea)
    .reduceRegion({
      reducer: ee.Reducer.sum(),
      geometry: aoi,
      scale: 10,
      maxPixels: 1e9
    });

  print(
    'Deforestation Area (sq.m):',
    ee.Number(defArea.values().get(0))
  );

  print(
    'Afforestation Area (sq.m):',
    ee.Number(affArea.values().get(0))
  );
}

// =====================
// 12. UI
// =====================
var yearList = [
  '2020',
  '2025'
];

var select = ui.Select({
  items: yearList,
  placeholder: 'Select Year',
  onChange: function(year) {
    showChange(parseInt(year));
  }
});

var panel = ui.Panel({
  widgets: [
    ui.Label('Compare with Previous Period'),
    select
  ],
  style: {
    position: 'top-left'
  }
});

Map.add(panel);

// =====================
// 13. LEGEND
// =====================
var legend = ui.Panel({
  style: {
    position: 'bottom-left',
    padding: '8px 15px',
    backgroundColor: 'white'
  }
});

legend.add(ui.Label({
  value: 'Legend',
  style: {
    fontWeight: 'bold',
    fontSize: '14px'
  }
}));

function addLegend(color, name) {

  var row = ui.Panel({
    widgets: [
      ui.Label({
        style: {
          backgroundColor: color,
          padding: '8px',
          margin: '0 0 4px 0'
        }
      }),
      ui.Label(name, {
        margin: '0 0 4px 6px'
      })
    ],
    layout: ui.Panel.Layout.Flow('horizontal')
  });

  legend.add(row);
}

addLegend('green', 'Vegetation');
addLegend('blue', 'Afforestation');
addLegend('red', 'Deforestation');

Map.add(legend);

// =====================
// 14. DEFAULT
// =====================
showChange(2025);
