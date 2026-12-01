// Prepare the exact detail presentation once on API/SSR, not a full reference book per browser.
import {
  getProductImage,
  getProductImageAlt,
} from '../shared/productImages.js';
import { publicTechnicalText } from '../shared/productBuyerContent.js';
import { buildProductDesignation } from '../shared/productDesignation.js';
import { getImageVariants } from './responsiveImages.js';
import { prepareProductConstructionDetail } from './catalogConstructionDetail.js';
export function prepareProductDetail(
  product,
  image = getProductImage(product),
  { designationDecoded = buildProductDesignation(product) } = {}
) {
  const detail = prepareProductConstructionDetail(product, designationDecoded);
  const decoded = detail.designationDecoded;
  const content = detail.catalogContent;
  return {
    ...detail,
    description: publicTechnicalText(detail.description),
    ...(content && {
      catalogContent: {
        ...content,
        text: publicTechnicalText(content.text),
        construction: publicTechnicalText(content.construction),
        application: publicTechnicalText(content.application),
        selection: publicTechnicalText(content.selection),
      },
    }),
    designationDecoded: {
      ...decoded,
      description: publicTechnicalText(decoded.description),
      tokens: decoded.tokens.map((token) => ({
        ...token,
        text: publicTechnicalText(token.text),
      })),
      warnings: decoded.warnings.map(publicTechnicalText),
      manufacturerTexts: [],
      sources: [],
    },
    image,
    imageVariants: getImageVariants(image),
    imageAlt: getProductImageAlt(product, image),
  };
}
