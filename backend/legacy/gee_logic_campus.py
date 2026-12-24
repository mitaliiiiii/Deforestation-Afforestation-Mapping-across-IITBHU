import ee

# Use a function to get the AOI to ensure EE is initialized before creation
def get_aoi():
    return ee.Geometry.Polygon([
        [
            [82.99391066168148, 25.279023020106862],
            [82.98901831243832, 25.278402126903618],
            [82.98567091558773, 25.276306588884793],
            [82.98446928594906, 25.274987157491122],
            [82.98266684149105, 25.26823454873056],
            [82.98146521185238, 25.264043085371803],
            [82.98163687322933, 25.25938573414005],
            [82.98120771978695, 25.254262441466526],
            [82.98077856634457, 25.253408538342462],
            [82.98326765631039, 25.253020398574353],
            [82.98678671453793, 25.253486166147265],
            [82.99021994207699, 25.252865142319813],
            [82.99322401617367, 25.25278751411815],
            [82.99588476751644, 25.254417695935025],
            [82.9963997516473, 25.25760036880438],
            [82.99691473577816, 25.26047246540595],
            [82.99794470403988, 25.263034007765025],
            [82.99871718023617, 25.266138835141145],
            [82.99974714849789, 25.270097374879445],
            [83.00051962469418, 25.272969175845148],
            [83.00103460882504, 25.275685681780818],
            [83.0018929157098, 25.277626005931335],
            [82.99854551885922, 25.2786349622272],
            [82.99476896856625, 25.279100631533847],
            [82.99391066168148, 25.279023020106862]
        ]
    ])

def mask_s2_clouds(image):
    qa = image.select('QA60')
    cloud_bit_mask = 1 << 10
    cirrus_bit_mask = 1 << 11
    mask = qa.bitwiseAnd(cloud_bit_mask).eq(0).And(
        qa.bitwiseAnd(cirrus_bit_mask).eq(0)
    )
    return image.updateMask(mask).divide(10000)

def get_seasonal_composite(year):
    start_date = f'{year}-06-01'
    end_date = f'{year}-09-30'
    
    aoi = get_aoi()
    collection = (ee.ImageCollection('COPERNICUS/S2_HARMONIZED')
                  .filterBounds(aoi)
                  .filterDate(start_date, end_date)
                  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 20))
                  .map(mask_s2_clouds))
    
    # Take top 20 images and compute mean
    composite = collection.limit(20).mean().clip(aoi)
    return composite

def calculate_ndvi(image):
    return image.normalizedDifference(['B8', 'B4']).rename('NDVI')

def get_tile_url(image, vis_params):
    try:
        # Use visualize() before getMapId() as per critical requirement
        map_id = image.visualize(**vis_params).getMapId()
        return f"https://earthengine.googleapis.com/map/{map_id['mapid']}/{{z}}/{{x}}/{{y}}?token={map_id['token']}"
    except Exception as e:
        print(f"Error generating tile URL: {e}")
        return ""

def get_data_for_year(year):
    curr_composite = get_seasonal_composite(year)
    prev_composite = get_seasonal_composite(year - 1)
    
    curr_ndvi = calculate_ndvi(curr_composite)
    prev_ndvi = calculate_ndvi(prev_composite)
    
    # Logic:
    # currGreen = NDVI > 0.3
    # prevGreen = NDVI > 0.3
    # currStrong = NDVI > 0.35
    
    curr_green = curr_ndvi.gt(0.3)
    prev_green = prev_ndvi.gt(0.3)
    curr_strong = curr_ndvi.gt(0.35)
    
    # Afforestation: currStrong AND NOT prevGreen
    afforestation = curr_strong.And(prev_green.Not()).selfMask()
    
    # Deforestation: prevGreen AND NOT currGreen
    deforestation = prev_green.And(curr_green.Not()).selfMask()
    
    # Base vegetation mask for current year (for visualization)
    vegetation = curr_green.selfMask()
    
    # Area Calculation
    pixel_area = ee.Image.pixelArea()
    
    def_area_img = deforestation.multiply(pixel_area)
    aff_area_img = afforestation.multiply(pixel_area)
    total_veg_img = prev_green.multiply(pixel_area) # Use previous year as base for total veg? 
    # Actually user said: percentChange = ((affArea - defArea) / totalVegetationArea) * 100
    # Usually totalVegetationArea is the total possible vegetation or current/prev.
    # Instruction 3 says: total_veg = currGreen.multiply(pixelArea).reduceRegion(...)
    total_veg_img = curr_green.multiply(pixel_area)

    # Ensure keys are correct; reduceRegion usually uses band name as key
    # Wrapping in ee.Number for robustness
    aoi = get_aoi()
    def_area = ee.Number(def_area_img.reduceRegion(
        reducer=ee.Reducer.sum(),
        geometry=aoi,
        scale=10,
        maxPixels=1e9
    ).values().get(0)).fillna(0)
    
    aff_area = ee.Number(aff_area_img.reduceRegion(
        reducer=ee.Reducer.sum(),
        geometry=aoi,
        scale=10,
        maxPixels=1e9
    ).values().get(0)).fillna(0)
    
    total_veg_area = ee.Number(total_veg_img.reduceRegion(
        reducer=ee.Reducer.sum(),
        geometry=aoi,
        scale=10,
        maxPixels=1e9
    ).values().get(0)).fillna(0)
    
    # Convert to standard Python numbers
    def_area_val = def_area.getInfo()
    aff_area_val = aff_area.getInfo()
    total_veg_val = total_veg_area.getInfo()
    
    percent_change = 0
    if total_veg_val > 0:
        percent_change = ((aff_area_val - def_area_val) / total_veg_val) * 100
        
    # Visualization URLs
    veg_vis = {"palette": ["00FF00"]}  # Green
    aff_vis = {"palette": ["0000FF"]}  # Blue
    def_vis = {"palette": ["FF0000"]}  # Red
    
    return {
        "defArea": round(def_area_val, 2),
        "affArea": round(aff_area_val, 2),
        "percentChange": round(percent_change, 2),
        "tiles": {
            "vegetation": get_tile_url(vegetation, veg_vis),
            "afforestation": get_tile_url(afforestation, aff_vis),
            "deforestation": get_tile_url(deforestation, def_vis)
        },
        "aoi": [25.266, 82.990] # Center for frontend
    }
