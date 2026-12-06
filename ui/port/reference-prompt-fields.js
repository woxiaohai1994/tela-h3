/** Writing fields for reference prompts. */
(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.ReferencePromptFields = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
    'use strict';

    // These are writing prompts, never default content for a model request.
    const sections = Object.freeze([
        { id: 'scene', title: '构图与背景', fieldIds: ['composition', 'background'] },
        { id: 'style', title: '风格与表现', fieldIds: ['aesthetics', 'lighting', 'medium', 'photography', 'art_style', 'color_palette'] },
        { id: 'requirements', title: '补充要求', fieldIds: ['constraints'] }
    ].map(section => Object.freeze({ ...section, fieldIds: Object.freeze(section.fieldIds) })));

    const fields = Object.freeze([
        { id: 'composition', sectionId: 'scene', title: '构图', placeholder: '描述主体位置、视角、前后关系与留白；已画框的位置会自动加入提示词', maxLength: 8000 },
        { id: 'background', sectionId: 'scene', title: '背景', placeholder: '描述背景环境、场景与空间；如需沿用参考图背景，可明确说明', maxLength: 8000 },
        { id: 'aesthetics', sectionId: 'style', title: '风格与氛围', placeholder: '描述整体视觉风格、质感和氛围，例如自然、复古、电影感', maxLength: 4000 },
        { id: 'lighting', sectionId: 'style', title: '光线', placeholder: '描述光源、方向、明暗和阴影，例如窗边柔光、侧面轮廓光', maxLength: 4000 },
        { id: 'medium', sectionId: 'style', title: '表现形式', placeholder: '例如摄影、插画、3D 渲染、绘画或平面设计', maxLength: 4000 },
        { id: 'photography', sectionId: 'style', title: '摄影与镜头', placeholder: '描述拍摄距离、镜头、景深或相机视角，例如近景、35mm、浅景深', maxLength: 4000 },
        { id: 'art_style', sectionId: 'style', title: '艺术风格', placeholder: '描述绘画技法与视觉表现，例如水彩、扁平矢量插画、纸张纹理', maxLength: 4000 },
        { id: 'color_palette', sectionId: 'style', title: '配色', placeholder: '描述主色、辅助色与色彩关系，也可填写色值，例如暖白与深绿、#F5F1E8', maxLength: 4000 },
        { id: 'constraints', sectionId: 'requirements', title: '补充要求', placeholder: '补充需要保留的内容、应避免的变化或其他明确要求', maxLength: 8000 }
    ].map(field => Object.freeze(field)));
    const byId = new Map(fields.map(field => [field.id, field]));

    function getField(id) { return byId.get(id) || null; }

    return Object.freeze({ sections, fields, getField });
});
