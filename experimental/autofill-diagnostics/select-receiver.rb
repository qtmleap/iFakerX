require 'json'
require 'xcodeproj'
require 'digest'

project_path, source_directory = ARGV
abort 'Pass project and diagnostic source directory' unless ARGV.length == 2
source_directory = File.realpath(source_directory)
abort 'Diagnostic directory required' unless source_directory.end_with?('/experimental/autofill-diagnostics')
project = Xcodeproj::Project.open(project_path)
receiver = project.targets.find { |target| target.name == 'NativeAutoFillReceiver' }
abort 'Pinned receiver required' unless receiver && receiver.build_configurations.all? { |build| build.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] == 'jp.qleap.ifakerx.NativeProbe.Receiver' }
before = project.targets.reject { |target| target == receiver }.map { |target| [target.uuid, target.source_build_phase.to_hash] }.to_h
bootstrap = receiver.source_build_phase.files.map(&:file_ref).find { |reference| File.basename(reference.path) == 'ReceiverBootstrap.swift' }
abort 'Receiver bootstrap required' unless bootstrap
receiver.source_build_phase.files.to_a.each(&:remove_from_project)
receiver.source_build_phase.add_file_reference(bootstrap)
paths = ['TimelineReceiverViewController.swift', 'AutoFillTimeline.swift'].map { |name| File.join(source_directory, name) }
paths.each do |path|
  abort 'Missing diagnostic source' unless File.file?(path)
  reference = project.main_group.new_file(path)
  reference.source_tree = '<absolute>'
  receiver.source_build_phase.add_file_reference(reference)
end
project.save
reloaded = Xcodeproj::Project.open(project_path)
actual = reloaded.targets.find { |target| target.name == 'NativeAutoFillReceiver' }
abort 'Exact receiver source phase required' unless actual.source_build_phase.files.map { |file| File.basename(file.file_ref.path) }.sort == ['ReceiverBootstrap.swift', 'TimelineReceiverViewController.swift', 'AutoFillTimeline.swift'].sort
after = reloaded.targets.reject { |target| target == actual }.map { |target| [target.uuid, target.source_build_phase.to_hash] }.to_h
abort 'Other targets changed' unless before == after
puts JSON.generate({ 'receiverSources' => paths, 'otherSourcePhasesPreserved' => true, 'sha256' => paths.to_h { |path| [path, Digest::SHA256.file(path).hexdigest] } })
