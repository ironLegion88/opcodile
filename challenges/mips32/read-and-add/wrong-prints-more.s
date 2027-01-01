# fails: 5 and 7
.data
text: .asciiz "The sum is "
.text
    li    $v0, 5
    syscall
    move  $t0, $v0

    li    $v0, 5
    syscall
    addu  $t0, $t0, $v0

    la    $a0, text
    li    $v0, 4
    syscall
    move  $a0, $t0
    li    $v0, 1
    syscall
