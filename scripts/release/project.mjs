import { validateConfig } from './preflight.mjs';

function replaceCount(source, pattern, replacement, count, description) {
  const matches = [...source.matchAll(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`))];
  if (matches.length !== count) throw new Error(`Unsupported project template: ${description} count ${matches.length}, expected ${count}`);
  return source.replace(pattern, typeof replacement === 'function' ? replacement : () => replacement);
}

export function buildConfigOwners(projectText) {
  const listOwners = new Map();
  for (const match of projectText.matchAll(/([A-F0-9]{24}) \/\* [^\n]+ \*\/ = \{\n\t\t\tisa = PBXNativeTarget;([\s\S]*?)\n\t\t\};/g)) {
    const body = match[2];
    const listId = body.match(/buildConfigurationList = ([A-F0-9]{24})/)?.[1];
    const name = body.match(/\bname = (?:"([^"]+)"|([^;\s]+));/);
    if (listId && (name?.[1] || name?.[2])) listOwners.set(listId, `PBXNativeTarget "${name[1] || name[2]}"`);
  }
  const configOwners = new Map();
  for (const match of projectText.matchAll(/([A-F0-9]{24}) \/\* ([^\n]+) \*\/ = \{\n\t\t\tisa = XCConfigurationList;\n\t\t\tbuildConfigurations = \(([\s\S]*?)\n\t\t\t\);/g)) {
    const owner = listOwners.get(match[1]) || match[2];
    for (const entry of match[3].matchAll(/([A-F0-9]{24})/g)) configOwners.set(entry[1], owner);
  }
  return configOwners;
}

export function patchProject(projectText, input) {
  const config = validateConfig(input);
  const configOwners = buildConfigOwners(projectText);
  let configurations = 0;
  let targetConfigurations = 0;
  let appConfigurations = 0;
  let extensionConfigurations = 0;
  let output = projectText.replace(/([A-F0-9]{24}) \/\* ([^\n]+) \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;(?:\n\t\t\tbaseConfigurationReference = [^;]+;)?\n\t\t\tbuildSettings = \{([\s\S]*?)\n\t\t\t\};\n\t\t\tname = (Debug|Release);\n\t\t\};/g, (block, identifier, title) => {
    configurations += 1;
    let updated = replaceCount(block, /IPHONEOS_DEPLOYMENT_TARGET = [^;]+;/g, `IPHONEOS_DEPLOYMENT_TARGET = ${config.minimumOS};`, 1, 'deployment');
    const owner = title.includes('PBXNativeTarget') ? title : (configOwners.get(identifier) || title);
    if (!owner.includes('PBXNativeTarget')) return updated;
    targetConfigurations += 1;
    const extension = owner.includes(`"${config.appName} Extension"`);
    if (extension) extensionConfigurations += 1;
    else {
      if (!owner.includes(`"${config.appName}"`)) throw new Error(`Unsupported project target name: ${owner}`);
      appConfigurations += 1;
      updated = replaceCount(updated, /INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = [^;]+;/g, 'INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = "UIInterfaceOrientationPortrait";', 1, 'iPhone orientation');
    }
    updated = replaceCount(updated, /CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${config.build};`, 1, 'build number');
    updated = replaceCount(updated, /MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${config.version};`, 1, 'marketing version');
    updated = replaceCount(updated, /PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g, `PRODUCT_BUNDLE_IDENTIFIER = ${config.bundleId}${extension ? '.Extension' : ''};`, 1, 'bundle identity');
    updated = replaceCount(updated, /INFOPLIST_KEY_CFBundleDisplayName = [^;]+;/g, `INFOPLIST_KEY_CFBundleDisplayName = ${JSON.stringify(`${config.displayName}${extension ? ' Extension' : ''}`)};`, 1, 'display name');
    if (/DEVELOPMENT_TEAM\s*=|CODE_SIGN_ENTITLEMENTS\s*=|ITSAppUsesNonExemptEncryption/.test(updated)) throw new Error('Unexpected inherited signing or compliance setting');
    const encryption = !extension && config.usesNonExemptEncryption !== null ? `\n\t\t\t\tINFOPLIST_KEY_ITSAppUsesNonExemptEncryption = ${config.usesNonExemptEncryption ? 'YES' : 'NO'};` : '';
    const entitlements = `${config.appName}${extension ? ' Extension/Extension' : '/App'}.entitlements`;
    return replaceCount(updated, /CODE_SIGN_STYLE = Automatic;/g, `CODE_SIGN_STYLE = Automatic;\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = ${JSON.stringify(entitlements)};\n\t\t\t\tDEVELOPMENT_TEAM = ${config.teamId};${encryption}`, 1, 'automatic signing');
  });
  if (configurations !== 6 || targetConfigurations !== 4 || appConfigurations !== 2 || extensionConfigurations !== 2) throw new Error(`Unsupported project template configuration counts (total=${configurations}, target=${targetConfigurations}, app=${appConfigurations}, ext=${extensionConfigurations})`);
  const identifiers = ['FACADE000000000000000001', 'FACADE000000000000000002', 'FACADE000000000000000003', 'FACADE000000000000000004'];
  if (identifiers.some((identifier) => output.includes(identifier)) || output.includes('PrivacyInfo.xcprivacy')) throw new Error('Unexpected existing privacy project entries');
  output = replaceCount(output, /\/\* End PBXBuildFile section \*\//g,
    `\t\t${identifiers[0]} /* PrivacyInfo.xcprivacy in Resources */ = {isa = PBXBuildFile; fileRef = ${identifiers[2]} /* PrivacyInfo.xcprivacy */; };\n\t\t${identifiers[1]} /* PrivacyInfo.xcprivacy in Resources */ = {isa = PBXBuildFile; fileRef = ${identifiers[3]} /* PrivacyInfo.xcprivacy */; };\n/* End PBXBuildFile section */`, 1, 'build file section');
  output = replaceCount(output, /\/\* End PBXFileReference section \*\//g,
    `\t\t${identifiers[2]} /* PrivacyInfo.xcprivacy */ = {isa = PBXFileReference; lastKnownFileType = text.xml; path = PrivacyInfo.xcprivacy; sourceTree = "<group>"; };\n\t\t${identifiers[3]} /* PrivacyInfo.xcprivacy */ = {isa = PBXFileReference; lastKnownFileType = text.xml; name = PrivacyInfo.xcprivacy; path = "Resources/PrivacyInfo.xcprivacy"; sourceTree = "<group>"; };\n/* End PBXFileReference section */`, 1, 'file reference section');
  let hostGroups = 0;
  let extensionGroups = 0;
  output = output.replace(/([A-F0-9]{24}) \/\* ([^\n]+) \*\/ = \{\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = \(([\s\S]*?)\n\t\t\t\);([\s\S]*?)\n\t\t\};/g, (block, identifier, title, children, suffix) => {
    let reference;
    if (/\bpath = Resources;/.test(suffix) && children.includes('/* Main.html */')) {
      hostGroups += 1;
      reference = identifiers[2];
    } else if (title === `${config.appName} Extension` && (children.includes('/* manifest.json */') || children.includes('/* SafariWebExtensionHandler.swift */'))) {
      extensionGroups += 1;
      reference = identifiers[3];
    } else return block;
    return block.replace('children = (', `children = (\n\t\t\t\t${reference} /* PrivacyInfo.xcprivacy */,`);
  });
  let hostPhases = 0;
  let extensionPhases = 0;
  output = output.replace(/([A-F0-9]{24}) \/\* Resources \*\/ = \{\n\t\t\tisa = PBXResourcesBuildPhase;[\s\S]*?\n\t\t\tfiles = \(([\s\S]*?)\n\t\t\t\);[\s\S]*?\n\t\t\};/g, (block, identifier, files) => {
    let reference;
    if (files.includes('/* Main.html in Resources */')) {
      hostPhases += 1;
      reference = identifiers[0];
    } else if (files.includes('/* manifest.json in Resources */')) {
      extensionPhases += 1;
      reference = identifiers[1];
    } else throw new Error('Unsupported project resources phase');
    return block.replace('files = (', `files = (\n\t\t\t\t${reference} /* PrivacyInfo.xcprivacy in Resources */,`);
  });
  if ([hostGroups, extensionGroups, hostPhases, extensionPhases].some((count) => count !== 1)) {
    throw new Error(`Unsupported project template privacy resource groups or phases (hostGroups=${hostGroups}, extensionGroups=${extensionGroups}, hostPhases=${hostPhases}, extensionPhases=${extensionPhases})`);
  }
  const localeIds = ['FACADE000000000000000005', 'FACADE000000000000000006', 'FACADE000000000000000007', 'FACADE000000000000000008'];
  if (localeIds.some((identifier) => output.includes(identifier)) || output.includes('Localizable.strings')) throw new Error('Unexpected existing localization project entries');
  output = replaceCount(output, /\/\* End PBXBuildFile section \*\//g,
    `\t\t${localeIds[0]} /* Localizable.strings in Resources */ = {isa = PBXBuildFile; fileRef = ${localeIds[1]} /* Localizable.strings */; };\n/* End PBXBuildFile section */`, 1, 'localization build section');
  output = replaceCount(output, /\/\* End PBXFileReference section \*\//g,
    `\t\t${localeIds[2]} /* en */ = {isa = PBXFileReference; lastKnownFileType = text.plist.strings; name = en; path = en.lproj/Localizable.strings; sourceTree = "<group>"; };\n\t\t${localeIds[3]} /* ja */ = {isa = PBXFileReference; lastKnownFileType = text.plist.strings; name = ja; path = ja.lproj/Localizable.strings; sourceTree = "<group>"; };\n/* End PBXFileReference section */`, 1, 'localization file section');
  output = output.replace(`${identifiers[2]} /* PrivacyInfo.xcprivacy */,`, `${identifiers[2]} /* PrivacyInfo.xcprivacy */,\n\t\t\t\t${localeIds[1]} /* Localizable.strings */,`);
  output = output.replace(`${identifiers[0]} /* PrivacyInfo.xcprivacy in Resources */,`, `${identifiers[0]} /* PrivacyInfo.xcprivacy in Resources */,\n\t\t\t\t${localeIds[0]} /* Localizable.strings in Resources */,`);
  const variant = `\t\t${localeIds[1]} /* Localizable.strings */ = {\n\t\t\tisa = PBXVariantGroup;\n\t\t\tchildren = (\n\t\t\t\t${localeIds[2]} /* en */,\n\t\t\t\t${localeIds[3]} /* ja */,\n\t\t\t);\n\t\t\tname = Localizable.strings;\n\t\t\tsourceTree = "<group>";\n\t\t};\n`;
  if (output.includes('/* End PBXVariantGroup section */')) output = replaceCount(output, /\/\* End PBXVariantGroup section \*\//g, `${variant}/* End PBXVariantGroup section */`, 1, 'localization variant section');
  else output = replaceCount(output, /\/\* End PBXGroup section \*\//g, `/* End PBXGroup section */\n/* Begin PBXVariantGroup section */\n${variant}/* End PBXVariantGroup section */`, 1, 'localization new variant section');
  output = replaceCount(output, /developmentRegion = [^;]+;/g, 'developmentRegion = en;', 1, 'development region');
  output = replaceCount(output, /knownRegions = \([\s\S]*?\);/g, 'knownRegions = (en, ja, Base);', 1, 'known regions');
  return output;
}
