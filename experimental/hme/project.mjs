const IDS = Object.freeze({
  buildFile: 'FACADE000000000000000009',
  variant: 'FACADE00000000000000000A',
  en: 'FACADE00000000000000000B',
  ja: 'FACADE00000000000000000C',
});
const LOCALIZABLE = Object.freeze({ buildFile: 'FACADE000000000000000005', variant: 'FACADE000000000000000006' });

function occurrences(source, needle) {
  return source.split(needle).length - 1;
}

function insertOnce(source, anchor, addition, description) {
  const count = occurrences(source, anchor);
  if (count !== 1) throw new Error(`Unsupported project template: ${description} count ${count}, expected 1`);
  return source.replace(anchor, () => `${anchor}${addition}`);
}

export function patchHmeProject(projectText) {
  if (typeof projectText !== 'string') throw new Error('Project text is required');
  if (Object.values(IDS).some((identifier) => projectText.includes(identifier)) || projectText.includes('ExperimentalHme.strings')) throw new Error('Unexpected existing experimental project entries');
  const buildAnchor = `${LOCALIZABLE.buildFile} /* Localizable.strings in Resources */,`;
  const groupAnchor = `${LOCALIZABLE.variant} /* Localizable.strings */,`;
  const buildDefinition = `${LOCALIZABLE.buildFile} /* Localizable.strings in Resources */ = {isa = PBXBuildFile; fileRef = ${LOCALIZABLE.variant} /* Localizable.strings */; };`;
  const variantDefinition = `${LOCALIZABLE.variant} /* Localizable.strings */ = {\n\t\t\tisa = PBXVariantGroup;`;
  for (const [anchor, description] of [[buildDefinition, 'localization build file'], [variantDefinition, 'localization variant group']]) {
    const count = occurrences(projectText, anchor);
    if (count !== 1) throw new Error(`Unsupported project template: ${description} count ${count}, expected 1`);
  }
  if (occurrences(projectText, buildAnchor) !== 1) throw new Error(`Unsupported project template: localization resources phase count ${occurrences(projectText, buildAnchor)}, expected 1`);
  let output = projectText;
  output = insertOnce(output, buildDefinition, `\n\t\t${IDS.buildFile} /* ExperimentalHme.strings in Resources */ = {isa = PBXBuildFile; fileRef = ${IDS.variant} /* ExperimentalHme.strings */; };`, 'build file definition');
  const fileReferences = `\t\t${IDS.en} /* en */ = {isa = PBXFileReference; lastKnownFileType = text.plist.strings; name = en; path = en.lproj/ExperimentalHme.strings; sourceTree = "<group>"; };\n\t\t${IDS.ja} /* ja */ = {isa = PBXFileReference; lastKnownFileType = text.plist.strings; name = ja; path = ja.lproj/ExperimentalHme.strings; sourceTree = "<group>"; };\n`;
  const referenceEnd = '/* End PBXFileReference section */';
  if (occurrences(output, referenceEnd) !== 1) throw new Error(`Unsupported project template: file reference section count ${occurrences(output, referenceEnd)}, expected 1`);
  output = output.replace(referenceEnd, () => `${fileReferences}${referenceEnd}`);
  const variant = `\t\t${IDS.variant} /* ExperimentalHme.strings */ = {\n\t\t\tisa = PBXVariantGroup;\n\t\t\tchildren = (\n\t\t\t\t${IDS.en} /* en */,\n\t\t\t\t${IDS.ja} /* ja */,\n\t\t\t);\n\t\t\tname = ExperimentalHme.strings;\n\t\t\tsourceTree = "<group>";\n\t\t};\n`;
  const variantEnd = '/* End PBXVariantGroup section */';
  if (occurrences(output, variantEnd) !== 1) throw new Error(`Unsupported project template: variant section count ${occurrences(output, variantEnd)}, expected 1`);
  output = output.replace(variantEnd, () => `${variant}${variantEnd}`);
  const groupMatches = [...output.matchAll(/([A-F0-9]{24}) \/\* ([^\n]+) \*\/ = \{\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = \(([\s\S]*?)\n\t\t\t\);/g)].filter((match) => match[3].includes(groupAnchor));
  if (groupMatches.length !== 1 || !/\/\* Main\.html \*\//.test(groupMatches[0][3])) throw new Error(`Unsupported project template: host resources group count ${groupMatches.length}, expected 1`);
  output = output.replace(groupMatches[0][0], () => groupMatches[0][0].replace(groupAnchor, () => `${groupAnchor}\n\t\t\t\t${IDS.variant} /* ExperimentalHme.strings */,`));
  const phaseMatches = [...output.matchAll(/([A-F0-9]{24}) \/\* Resources \*\/ = \{\n\t\t\tisa = PBXResourcesBuildPhase;[\s\S]*?\n\t\t\tfiles = \(([\s\S]*?)\n\t\t\t\);/g)].filter((match) => match[2].includes(buildAnchor));
  if (phaseMatches.length !== 1 || !phaseMatches[0][2].includes('/* Main.html in Resources */')) throw new Error(`Unsupported project template: app resources phase count ${phaseMatches.length}, expected 1`);
  output = output.replace(phaseMatches[0][0], () => phaseMatches[0][0].replace(buildAnchor, () => `${buildAnchor}\n\t\t\t\t${IDS.buildFile} /* ExperimentalHme.strings in Resources */,`));
  return output;
}
